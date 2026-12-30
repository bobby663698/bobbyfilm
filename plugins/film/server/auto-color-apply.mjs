// @ts-check
/**
 * Real automatic colour matching (Codex §5 自动调色): sample actual RGB frames from the project's video clips and
 * from a reference video or still image, compute measured/target statistics, derive `--fx-*` CSS + FFmpeg `eq` /
 * `colorbalance` filters via `autoColor`, and write them to the chosen clips as one undoable edit.
 * Nothing here invents statistics: an undecodable file returns the real reason and the film stays untouched.
 */
import { hasPicture } from '../lib/film-doc.mjs';
import { autoColor } from 'bobbyfilm/kernel/server/auto-color';
import { sampleReference, shotsFromSamples } from 'bobbyfilm/kernel/server/remake-route';
import { readable } from 'bobbyfilm/kernel/server/files';

const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const STILL = /\.(?:png|jpe?g|webp|bmp|gif)$/i;
const DEFAULT_TARGET = { luma: 0.52, sat: 0.36, contrast: 0.14, warmth: 0 };
const FX_KEYS = new Set(['--fx-brightness', '--fx-contrast', '--fx-saturate', '--fx-hue']);

/**
 * Measure real RGB frames of a local video or still image through FFmpeg.
 * @param {any} file @param {{ sample?: any, still?: boolean }} [opts]
 * @returns {{ ok: true, stats: { luma: number, sat: number, contrast: number, warmth: number }, sampled: number, duration?: number } | { ok: false, reason: string }}
 */
export function measureColor(file, opts = {}) {
  const sample = opts.sample ?? sampleReference;
  const still = opts.still === true || STILL.test(file);
  const decoded = sample(file, undefined, { still });
  if (!decoded || decoded.ok === false || !Array.isArray(decoded.samples) || !decoded.samples.length) {
    return { ok: false, reason: decoded?.reason ?? 'NO_DECODABLE_FRAMES' };
  }
  const derived = shotsFromSamples(decoded.samples, []);
  return { ok: true, stats: derived.stats ?? DEFAULT_TARGET, sampled: derived.sampled, duration: decoded.duration };
}

/** Merge `--fx-*` declarations into a clip's style, replacing same-named properties in place. */
export function setFxStyle(/** @type {any} */ existing, /** @type {any} */ changes) {
  const kept = String(existing ?? '').split(';').map((s) => s.trim()).filter(Boolean)
    .filter((s) => ![...FX_KEYS].some((k) => s.toLowerCase().startsWith(`${k}:`)));
  return [...kept, ...Object.entries(changes).map(([k, v]) => `${k}: ${v}`)].join('; ');
}

/** All picture clips of the film, with their instance id, source and track lock flag. */
export function pictureClips(/** @type {any} */ value) {
  /** @type {Array<{ id: string, src: string, name: string, track: number, locked: boolean, style: unknown }>} */
  const out = [];
  value.tracks.forEach((/** @type {any} */ track, /** @type {any} */ t) => {
    for (const c of track.clips) {
      if (!hasPicture(c.src)) continue;
      const src = String(c.src ?? '');
      out.push({ id: String(c.id ?? ''), src, name: src.split(/[\\/]/).filter(Boolean).pop() || src, track: t, locked: Boolean(track.locked), style: c.style });
    }
  });
  return out;
}

/**
 * Pure plan: apply a measured/target grade to the selected picture clips.
 * @param {any} value @param {{ measured?: any, target?: any, clipIds?: string[], all?: boolean, preset?: any, logWheels?: any, skinProtect?: boolean }} input
 * @returns {{ ok: false, reason: string, message?: string } | { ok: true, ops: any[], [key: string]: any }}
 */
export function planAutoColorApply(value, input = {}) {
  if (!isRecord(value) || !Array.isArray(value.tracks)) return { ok: false, reason: 'NO_FILM' };
  const all = pictureClips(value);
  const wanted = Array.isArray(input.clipIds) && input.clipIds.length
    ? all.filter((c) => input.clipIds?.includes(c.id)) : input.all === true ? all : [];
  if (!wanted.length) return { ok: false, reason: 'NO_CLIPS', message: '请先在时间线上选中有画面的片段，或勾选批量应用。' };
  if (wanted.some((c) => c.locked)) return { ok: false, reason: 'TRACK_LOCKED', message: '选中的片段里有锁定的轨道，先解锁再调色。' };
  const measured = isRecord(input.measured) ? input.measured : {};
  const target = isRecord(input.target) ? input.target : DEFAULT_TARGET;
  const grade = autoColor({ measured, target, skinProtect: input.skinProtect !== false, preset: input.preset, logWheels: input.logWheels });
  const ops = [{
    op: 'props',
    edits: wanted.map((c) => ({ clip: c.id, prop: 'style', value: setFxStyle(c.style, grade.css) })),
  }];
  return {
    ok: true, measured, target, css: grade.css, eq: grade.eq,
    ...(grade.wheelFilter ? { wheelFilter: grade.wheelFilter } : {}),
    skinProtected: grade.skinProtected, highlightsClipped: grade.highlightsClipped,
    note: grade.note, affected: wanted.map((c) => ({ id: c.id, name: c.name, track: c.track })), ops,
  };
}

/**
 * HTTP route registered on the film plugin:
 * `POST /projects/:project/auto-color` → real frame sampling + `--fx-*` grade written as one undoable edit.
 * @param {any} req @param {any} res @param {string} at @param {any} body
 * @param {{ readFilm: (root: string) => Promise<any>, editFilm: (root: string, base: any, ops: any[], opts: any) => Promise<any>, revOf: (text: string) => string, measure?: typeof measureColor }} io
 */
export async function autoColorRoute(req, res, at, body, io) {
  const json = (/** @type {number} */ status, /** @type {unknown} */ value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
    return true;
  };
  const now = await io.readFilm(at);
  if (body?.base != null && body.base !== now.rev) return json(409, { ok: false, reason: 'CONFLICT', rev: now.rev, message: '工程已变，请重新点一次自动调色。' });
  if (!now.value) return json(400, { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' });
  const all = pictureClips(now.value);
  const chosen = Array.isArray(body?.clipIds) && body.clipIds.length
    ? all.filter((c) => body.clipIds.includes(c.id))
    : body?.all === true ? all.slice(0, 12) : [];
  if (!chosen.length) return json(400, { ok: false, reason: 'NO_CLIPS', message: '请先在时间线上选中有画面的片段，或勾选批量应用。' });
  if (chosen.some((c) => c.locked)) return json(400, { ok: false, reason: 'TRACK_LOCKED', message: '选中的片段里有锁定的轨道，先解锁再调色。' });

  const measure = io.measure ?? measureColor;
  /** @type {Array<{ id: string, name: string, stats: any, sampled: number }>} */
  const samples = [];
  for (const c of chosen.slice(0, 12)) {
    try {
      const m = await measure(readable(at, c.src));
      if (m.ok) samples.push({ id: c.id, name: c.name, stats: m.stats, sampled: m.sampled });
    } catch (e) {
      return json(422, { ok: false, reason: 'SAMPLE_FAILED', clipId: c.id, message: String(/** @type {any} */ (e)?.message ?? e) });
    }
  }
  if (!samples.length) return json(422, { ok: false, reason: 'NO_DECODABLE_FRAMES', message: '选中的片段无法解码出真实画面，未改动工程。' });
  const avg = (/** @type {string} */ k) => r3(samples.reduce((a, s) => a + (num(s.stats[k]) || 0), 0) / samples.length);
  const measured = { luma: avg('luma'), sat: avg('sat'), contrast: avg('contrast'), warmth: avg('warmth') };

  let target = DEFAULT_TARGET;
  let reference = null;
  if (typeof body?.referencePath === 'string' && body.referencePath.trim()) {
    const ref = await measure(readable(at, body.referencePath.trim()));
    if (!ref.ok) return json(422, { ok: false, reason: 'REFERENCE_FAILED', message: `参考素材无法解码：${ref.reason}` });
    target = /** @type {{ luma: number, sat: number, contrast: number, warmth: number }} */ (ref.stats ?? DEFAULT_TARGET);
    reference = { path: body.referencePath.trim(), stats: ref.stats, sampled: ref.sampled };
  } else if (typeof body?.referenceClipId === 'string') {
    const rc = all.find((c) => c.id === body.referenceClipId);
    if (!rc) return json(400, { ok: false, reason: 'NO_REFERENCE', message: '找不到指定的参考片段。' });
    const ref = await measure(readable(at, rc.src));
    if (!ref.ok) return json(422, { ok: false, reason: 'REFERENCE_FAILED', message: `参考片段无法解码：${ref.reason}` });
    target = /** @type {{ luma: number, sat: number, contrast: number, warmth: number }} */ (ref.stats ?? DEFAULT_TARGET);
    reference = { clipId: rc.id, path: rc.src, stats: ref.stats, sampled: ref.sampled };
  }
  const plan = planAutoColorApply(now.value, { ...body, measured, target });
  if (!plan.ok) return json(422, plan);
  const done = await io.editFilm(at, body?.base ?? now.rev, plan.ops, { undo: true });
  return json(200, { ...plan, samples, reference, ...done, undo: { rev: now.rev, text: now.text } });
}
