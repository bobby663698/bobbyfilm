// @ts-check
/**
 * The capabilities that can really change the current film. The pure decision modules in capability-bridge.mjs
 * stay untouched (their tests and callers keep working); this module translates a person's choice into real `Op[]`
 * against the film on disk, using the same ops engine Editor uses. Every write goes through POST /projects/:project/edit
 * with `base` (409 on a stale view) and returns an undo snapshot the panel can take back.
 * Only capabilities with a real film field are listed: --fx-* effects, clip-path, motion keyframes, volumeKeys,
 * fade, speed, time and at. Pure decisions (EQ, chroma key, scopes, nested, word highlight) stay preview-only.
 */
import { clipKind, declarations, EFFECTS } from '../lib/film-doc.mjs';
import { speedCurveAt, shapeAt, SPEED_CURVE_MIN, SPEED_CURVE_MAX, SPEED_CURVE_SHAPES } from '../lib/speed-curve.mjs';

export const APPLYABLE = Object.freeze([
  'edit.trimMove',
  'edit.speedCurve',
  'edit.transition',
  'anim.easingPreset',
  'anim.keyframes',
  'audio.ducking',
  'color.adjust',
  'mask.path',
  'anim.curve',
  'anim.spatialPath',
  'anim.motionBlur',
  'audio.dynamics',
]);

const round = (/** @type {any} */ n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const isNum = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

class ApplyError extends Error {
  /** @param {string} message @param {string} code */
  constructor(message, code = 'INVALID_INPUT') {
    super(message);
    this.code = code;
  }
}

/** Every clip of the film, with its instance id, usage number of the same source, and the track's lock flag. */
export function clipsOf(/** @type {any} */ value) {
  /** @type {{ id: string, src: string, name: string, usage: number, at: number, time: number[], speed: number, volume: number, track: number, locked: boolean }[]} */
  const out = [];
  const usage = new Map();
  value.tracks.forEach((/** @type {any} */ track, /** @type {any} */ t) => {
    for (const c of track.clips) {
      const time = Array.isArray(c.time) ? c.time.map(Number) : [];
      const src = String(c.src ?? '');
      const n = (usage.get(src) ?? 0) + 1;
      usage.set(src, n);
      out.push({
        id: String(c.id ?? ''), src, name: src.split(/[\\/]/).filter(Boolean).pop() || src, usage: n,
        at: Number(c.at) || 0, time,
        speed: Number(c.speed) || 1, volume: Number(c.volume) || 1, track: t, locked: Boolean(track.locked),
      });
    }
  });
  return out;
}

function pick(/** @type {any} */ value, /** @type {any} */ input) {
  const id = input?.clipId ?? input?.clip;
  if (typeof id !== 'string' || !id) throw new ApplyError('请先选一个片段。');
  const found = clipsOf(value).find((c) => c.id === id);
  if (!found) throw new ApplyError(`片段「${id}」不在当前工程里，请重新选一次。`, 'NOT_FOUND');
  if (found.locked) throw new ApplyError('这条轨道已锁定，先解锁再改。', 'LOCKED');
  const raw = value.tracks[found.track].clips.find((/** @type {any} */ c) => String(c.id) === id);
  return { ...found, raw };
}

const prop = (/** @type {string} */ clip, /** @type {string} */ name, /** @type {import('./ops.mjs').PropValue} */ value) => ({ clip, prop: name, value });
/** @param {ReturnType<typeof prop>[]} list @returns {import('./ops.mjs').Op[]} */
const edits = (list) => [{ op: 'props', edits: list }];
const clamp = (/** @type {any} */ n, /** @type {any} */ lo, /** @type {any} */ hi) => Math.max(lo, Math.min(hi, n));
const easeAt = (/** @type {number} */ t, /** @type {string} */ ease) => {
  const u = clamp(t, 0, 1);
  if (ease === 'ease-in') return u * u;
  if (ease === 'ease-out') return 1 - (1 - u) * (1 - u);
  if (ease === 'ease-in-out') return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
  return u;
};

/** Merge CSS declarations into a clip's style, replacing same-named properties in place. */
function setStyle(/** @type {string | undefined} */ existing, /** @type {Record<string, string>} */ changes) {
  const kept = String(existing ?? '').split(';').map((s) => s.trim()).filter(Boolean)
    .filter((s) => !(Object.keys(changes)).some((k) => s.toLowerCase().startsWith(`${k.toLowerCase()}:`)));
  return [...kept, ...Object.entries(changes).map(([k, v]) => `${k}: ${v}`)].join('; ');
}

/**
 * An --fx-* value alone does not paint the clip. Add only the missing consumers from Film's
 * effect table, retaining the order of authored filters, animated effects and other declarations.
 * @param {string | undefined} existing @param {Record<string, string>} changes
 */
export function setFxStyle(existing, changes) {
  const parts = declarations(existing ?? '');
  const filters = parts.filter(([k]) => k === 'filter');
  const important = /\s*!important\s*$/i;
  const active = filters.findLast(([, v]) => important.test(v)) ?? filters.at(-1);
  const priority = active && important.test(active[1]) ? ' !important' : '';
  const prior = active?.[1].replace(important, '').trim() ?? '';
  const chain = /^(?:none|initial|unset|revert|revert-layer)$/i.test(prior) ? [] : [prior].filter(Boolean);
  const used = new Set(Array.from(prior.matchAll(/var\(\s*(--fx-[\w-]+)\s*(?:,|\))/g), m => m[1]));
  for (const [key, effect] of Object.entries(EFFECTS)) {
    const variable = '--fx-' + key;
    if (effect.filter && Object.hasOwn(changes, variable) && !used.has(variable)) chain.push(effect.filter);
  }
  const kept = parts.filter(([k]) => k !== 'filter' && !Object.hasOwn(changes, k));
  const result = [...kept, ...Object.entries(changes)].map(([k, v]) => k + ': ' + v);
  if (chain.length) result.push('filter: ' + chain.join(' ') + priority);
  else if (active) result.push('filter: ' + active[1]);
  return result.join('; ');
}

/**
 * Compute the real edit operations for one whitelisted capability.
 * @param {import('../lib/film-doc.mjs').FilmValue} value the film as it is now
 * @param {string} name allow-listed capability name
 * @param {any} input { clipId, ... }
 */
export function planApply(value, name, input) {
  if (!APPLYABLE.includes(name)) throw new ApplyError('这一项只做判定演示，不会改动工程。', 'PREVIEW_ONLY');
  const body = input && typeof input === 'object' ? input : {};

  if (name === 'edit.trimMove') {
    const clip = pick(value, body);
    const deltaMs = isNum(body.deltaMs) ? body.deltaMs : isNum(body.delta) ? body.delta * 1000 : 1000;
    if (Math.abs(deltaMs) < 1 || Math.abs(deltaMs) > 600_000) throw new ApplyError('修剪量要在 1 毫秒到 10 分钟之间。');
    const deltaSec = deltaMs / 1000 / (clip.speed || 1);
    const start = clip.time[0] ?? 0;
    const end = clip.time[1];
    if (body.edge === 'roll') {
      const track = value.tracks[clip.track];
      const at = track.clips.findIndex((/** @type {any} */ c) => c.id === clip.id);
      const next = track.clips[at + 1];
      if (!next) throw new ApplyError('卷动修剪需要这条轨道上后面还有一个片段。');
      const nextStart = Number(next.time?.[0] ?? 0) + deltaSec;
      const nextEnd = next.time?.[1] != null ? Number(next.time[1]) : Infinity;
      if (end == null || end + deltaSec <= start + 0.02 || nextStart < 0 || nextStart >= nextEnd - 0.02) {
        throw new ApplyError('已经到素材或相邻片段的边界，不能再卷动。');
      }
      return edits([
        prop(clip.id, 'end', round(end + deltaSec)),
        prop(String(next.id), 'start', round(nextStart)),
      ]);
    }
    if (body.edge === 'start') {
      const nextStart = start + deltaSec;
      if (nextStart < 0 || (end != null && nextStart >= end - 0.02)) throw new ApplyError('已经到素材边界，不能再修剪入点。');
      return edits([
        prop(clip.id, 'start', round(nextStart)),
        prop(clip.id, 'at', round(clip.at + deltaMs / 1000)),
      ]);
    }
    const nextEnd = (end ?? start + 1) + deltaSec;
    if (nextEnd <= start + 0.02) throw new ApplyError('片段不能短于 20 毫秒。');
    return edits([prop(clip.id, 'end', round(nextEnd))]);
  }

  if (name === 'edit.speedCurve') {
    const clip = pick(value, body);
    const shape = typeof body.shape === 'string' && SPEED_CURVE_SHAPES.some((s) => s === body.shape) ? body.shape : 'linear';
    let speed = body.speed;
    if (!isNum(speed) && isNum(body.from) && isNum(body.to)) {
      /* the six named shapes (06): speed at the playhead fraction t of the clip, 0.1×–10× */
      speed = speedCurveAt({ from: body.from, to: body.to, shape }, clamp(isNum(body.t) ? body.t : 0.5, 0, 1));
    } else if (!isNum(speed) && Array.isArray(body.points) && body.points.length) {
      const pts = body.points.filter((/** @type {any} */ p) => isNum(p?.t) && isNum(p?.speed)).sort((/** @type {any} */ a, /** @type {any} */ b) => a.t - b.t);
      const t = isNum(body.t) ? body.t : 0;
      if (!pts.length) throw new ApplyError('变速曲线没有可用的关键点。');
      speed = t <= pts[0].t ? pts[0].speed : t >= pts.at(-1).t ? pts.at(-1).speed
        : (() => {
          for (let i = 1; i < pts.length; i++) {
            if (t < pts[i].t) {
              const f = (t - pts[i - 1].t) / (pts[i].t - pts[i - 1].t);
              return pts[i - 1].speed + (pts[i].speed - pts[i - 1].speed) * shapeAt(shape, f);
            }
          }
          return pts.at(-1).speed;
        })();
    }
    if (!isNum(speed) || speed < SPEED_CURVE_MIN - 1e-9 || speed > SPEED_CURVE_MAX + 1e-9) throw new ApplyError('速度要在 0.1 倍到 10 倍之间。');
    return edits([prop(clip.id, 'speed', round(speed, 3))]);
  }

  if (name === 'edit.transition') {
    const clip = pick(value, body);
    const room = isNum(body.leftRoom) ? body.leftRoom : isNum(body.leftRoomMs) ? body.leftRoomMs / 1000 : 0.5;
    const right = isNum(body.rightRoom) ? body.rightRoom : isNum(body.rightRoomMs) ? body.rightRoomMs / 1000 : 0.5;
    const requested = isNum(body.requested) ? body.requested : isNum(body.requestedMs) ? body.requestedMs / 1000 : 0.5;
    const size = round(Math.max(0, Math.min(requested, room + right)), 3);
    const align = body.align === 'in' ? 'in' : body.align === 'out' ? 'out' : 'center';
    const fadeIn = align === 'out' ? 0 : align === 'in' ? size : round(size / 2, 3);
    const fadeOut = align === 'in' ? 0 : align === 'out' ? size : round(size - fadeIn, 3);
    return edits([prop(clip.id, 'fade', [fadeIn, fadeOut])]);
  }

  if (name === 'anim.easingPreset') {
    const clip = pick(value, body);
    const preset = body.preset === 'out' || body.preset === 'loop' ? body.preset : 'in';
    const clipSec = isNum(body.clipMs) ? body.clipMs / 1000 : isNum(body.duration) ? body.duration : 1;
    const span = round(Math.min(isNum(body.presetMs) ? body.presetMs / 1000 : clipSec / 2, clipSec / 2), 3);
    if (preset === 'loop') {
      return edits([prop(clip.id, 'motion', {
        opacity: [{ t: 0, v: 0 }, { t: round(span, 3), v: 1 }, { t: round(span * 2, 3), v: 0 }],
      })]);
    }
    return edits([prop(clip.id, 'fade', preset === 'in' ? [span, 0] : [0, span])]);
  }

  if (name === 'anim.keyframes') {
    const clip = pick(value, body);
    const keys = Array.isArray(body.keys) ? body.keys : [];
    if (!keys.length) throw new ApplyError('请先给出至少一个关键帧。');
    const op = body.op === 'copy' || body.op === 'move' || body.op === 'scale' || body.op === 'snap' ? body.op : 'copy';
    const at = isNum(body.at) ? body.at : 0;
    /** @type {Record<string, { t: number, v: any, ease?: string }[]>} */
    const motion = {};
    for (const k of keys) {
      if (!k || typeof k.prop !== 'string' || !isNum(k.t) || k.v === undefined) continue;
      let v = k.v;
      let t = k.t;
      if (op === 'move') t += at;
      if (op === 'scale' && typeof v === 'number') v = round(v * (isNum(body.factor) ? body.factor : 1), 4);
      if (op === 'snap' && typeof v === 'number') v = round(Math.round(v * 4) / 4, 4);
      (motion[k.prop] ??= []).push({ t: round(Math.max(0, t), 3), v });
    }
    if (!Object.keys(motion).length) throw new ApplyError('关键帧里没有可用的属性。');
    return edits([prop(clip.id, 'motion', motion)]);
  }

  if (name === 'audio.ducking') {
    const clip = pick(value, body);
    if (!clipKind(clip.src)) throw new ApplyError('请选一个声音或视频片段来压低音乐。');
    const spans = Array.isArray(body.speechSpans) ? body.speechSpans.filter((/** @type {any} */ s) => isNum(s?.from) && isNum(s?.to) && s.to > s.from) : [];
    if (!spans.length) throw new ApplyError('请先给出说话区间。');
    const db = isNum(body.musicLevel) ? body.musicLevel : -12;
    const duck = round(10 ** (db / 20), 4);
    const ramp = 0.15;
    /** @type {Array<[number, number, string?]>} */
    const keys = [[0, 1]];
    for (const s of spans.sort((/** @type {any} */ a, /** @type {any} */ b) => a.from - b.from)) {
      keys.push([round(Math.max(0, s.from - ramp), 3), 1, 'ease-in-out']);
      keys.push([round(s.from, 3), duck]);
      keys.push([round(s.to, 3), duck, 'ease-in-out']);
      keys.push([round(s.to + ramp, 3), 1]);
    }
    return edits([prop(clip.id, 'volumeKeys', keys)]);
  }

  if (name === 'color.adjust') {
    const clip = pick(value, body);
    const adj = body.adjust && typeof body.adjust === 'object' ? body.adjust : body;
    /** @type {Record<string, string>} */
    const changes = {};
    for (const [key, raw] of Object.entries(adj)) {
      const effect = key === 'hueRotate' ? 'hue' : key;
      if (!Object.prototype.hasOwnProperty.call(EFFECTS, effect) || !isNum(raw)) continue;
      const unit = /** @type {any} */ (EFFECTS)[effect].unit;
      let n;
      if (effect === 'blur' || effect === 'glow') n = clamp(Math.abs(raw), 0, 100);
      else if (effect === 'hue') n = clamp(raw, -360, 360);
      else if (effect === 'brightness' || effect === 'contrast' || effect === 'saturate') {
        n = clamp(Math.abs(raw) <= 1 ? 100 + raw * 100 : raw, 0, 400);
      } else n = clamp(Math.abs(raw) <= 1 ? raw * 100 : raw, 0, 100);
      changes[`--fx-${effect}`] = `${round(n, 2)}${unit}`;
    }
    if (!Object.keys(changes).length) throw new ApplyError('请给出至少一项有效的画面调整，例如亮度或对比度。');
    return edits([prop(clip.id, 'style', setFxStyle(clip.raw?.style, changes))]);
  }

  if (name === 'mask.path') {
    const clip = pick(value, body);
    const pts = Array.isArray(body.points) ? body.points.filter((/** @type {any} */ p) => isNum(p?.x) && isNum(p?.y)) : [];
    if (pts.length < 3) throw new ApplyError('蒙版路径至少需要 3 个控制点。');
    const pct = (/** @type {number} */ v) => `${round(Math.abs(v) <= 1 ? v * 100 : v, 2)}%`;
    const polygon = `polygon(${pts.map((/** @type {any} */ p) => `${pct(p.x)} ${pct(p.y)}`).join(', ')})`;
    return edits([prop(clip.id, 'style', setStyle(clip.raw?.style, { 'clip-path': polygon }))]);
  }

  if (name === 'anim.curve') {
    const clip = pick(value, body);
    const from = isNum(body.from) ? body.from : 0;
    const to = isNum(body.to) ? body.to : 1;
    const t = isNum(body.t) ? body.t : 0.5;
    const ease = typeof body.ease === 'string' ? body.ease : 'linear';
    const key = ['opacity', 'scale', 'rotate', 'translate'].includes(body.prop) ? body.prop : 'opacity';
    const duration = clamp(isNum(body.duration) ? body.duration : isNum(body.clipMs) ? body.clipMs / 1000 : 1, 0.1, 60);
    const mid = from + (to - from) * easeAt(t, ease);
    const val = (/** @type {number} */ v) => key === 'translate' ? [round(v, 4), round(v, 4)] : round(v, 4);
    return edits([prop(clip.id, 'motion', {
      [key]: [{ t: 0, v: val(from) }, { t: round(duration * clamp(t, 0, 1), 3), v: val(mid) }, { t: round(duration, 3), v: val(to) }],
    })]);
  }

  if (name === 'anim.spatialPath') {
    const clip = pick(value, body);
    const pts = Array.isArray(body.points) ? body.points.filter((/** @type {any} */ p) => isNum(p?.x) && isNum(p?.y)) : [];
    if (pts.length < 2) throw new ApplyError('空间路径至少需要 2 个位置点。');
    const stage = value.stage ?? { w: 1920, h: 1080 };
    const duration = clamp(isNum(body.duration) ? body.duration : isNum(body.clipMs) ? body.clipMs / 1000 : 1, 0.1, 60);
    const px = (/** @type {number} */ v, /** @type {number} */ size) => round(Math.abs(v) <= 1 ? v * size : v, 2);
    const first = pts[0];
    const keys = pts.map((/** @type {any} */ p, /** @type {any} */ i) => ({
      t: round((duration * i) / (pts.length - 1), 3),
      v: [
        body.lockAxis === 'y' ? px(first.x, stage.w) : px(p.x, stage.w),
        body.lockAxis === 'x' ? px(first.y, stage.h) : px(p.y, stage.h),
      ],
    }));
    return edits([prop(clip.id, 'motion', { translate: keys })]);
  }

  if (name === 'anim.motionBlur') {
    const clip = pick(value, body);
    const shutter = clamp(isNum(body.shutter) ? body.shutter : 0.5, 0.05, 1);
    const samples = clamp(isNum(body.samples) ? Math.round(body.samples) : 2, 1, 16);
    const blur = isNum(body.blur) ? clamp(body.blur, 0, 100) : body.moving === false ? 0 : round(shutter * samples * 4, 2);
    return edits([prop(clip.id, 'style', setStyle(clip.raw?.style, { '--fx-blur': `${blur}px` }))]);
  }

  if (name === 'audio.dynamics') {
    const clip = pick(value, body);
    if (!clipKind(clip.src)) throw new ApplyError('请选一个声音或视频片段来压低音量。');
    const level = clamp(isNum(body.level) ? body.level : 0, -60, 12);
    const threshold = clamp(isNum(body.threshold) ? body.threshold : -20, -60, 0);
    const ratio = clamp(isNum(body.ratio) ? body.ratio : 3, 1, 20);
    const limit = clamp(isNum(body.limit) ? body.limit : -1, -60, 0);
    const out = Math.min(level <= threshold ? level : threshold + (level - threshold) / ratio, limit);
    const gain = round(10 ** ((out - level) / 20), 4);
    const start = clip.time[0] ?? 0;
    const end = clip.time[1] != null && Number.isFinite(clip.time[1]) ? clip.time[1] : start + 10;
    const span = Math.max(0.1, end - start);
    const ramp = Math.min(0.1, span / 4);
    const keys = [
      [round(start, 3), 1],
      [round(start + ramp, 3), gain, 'ease-in-out'],
      [round(end - ramp, 3), gain, 'ease-in-out'],
      [round(end, 3), 1],
    ];
    return edits([prop(clip.id, 'volumeKeys', keys)]);
  }

  throw new ApplyError('这一项只做判定演示，不会改动工程。', 'PREVIEW_ONLY');
}
