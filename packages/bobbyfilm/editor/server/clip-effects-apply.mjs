// @ts-check
/**
 * Clip-level effects (Codex §5 片段级特效) with a real render and an undoable film edit.
 *
 * `planClipEffects` alone only produced an FFmpeg filter string. This module bakes that chain into a project-local
 * derived video for ONE clip, then writes the derived `src` and the effect settings (`data-bobbyfilm-clip-effects`)
 * through the film edit pipeline. Adjacent clips and the original source file are never touched, so the effect is
 * independent, adjustable, savable, undoable, and genuinely enters the exported film (the renderer plays the derived
 * file). Optical flow is requested only when the local ffmpeg actually advertises `minterpolate`.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { planClipEffects } from './clip-effects.mjs';
import { ffmpegBin } from './ffmpeg-bin.mjs';
import { readable } from './files.mjs';

const EFFECT_ATTR = 'data-bobbyfilm-clip-effects';
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const VIDEO_EXT = /\.(?:mp4|mov|m4v|webm|mkv|avi|mts|m2ts)$/i;

/** @param {any} clip */
export function effectSpec(clip) {
  const raw = clip?.attrs?.[EFFECT_ATTR];
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return isRecord(parsed) && parsed.enabled === true ? parsed : null;
  } catch { return null; }
}

/** @param {any} value @param {string} clipId */
export function findClip(value, clipId) {
  if (!isRecord(value) || !Array.isArray(value.tracks)) return null;
  for (let t = 0; t < value.tracks.length; t++) {
    const track = value.tracks[t];
    for (const clip of track?.clips ?? []) {
      if (String(clip?.id ?? '') === clipId) return { clip, track, t };
    }
  }
  return null;
}

/** Probe an input file's duration and native frame rate through ffprobe (real media, no guesses). @param {string} file */
export function probeClip(file) {
  const ffprobe = join(dirname(ffmpegBin()), 'ffprobe.exe');
  const bin = existsSync(ffprobe) ? ffprobe : 'ffprobe';
  const run = spawnSync(bin, ['-hide_banner', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,avg_frame_rate', '-of', 'json', file], { encoding: 'utf8', timeout: 30000 });
  if (run.status !== 0 || run.error) return { ok: false, reason: String(run.stderr || run.error?.message || 'ffprobe failed') };
  try {
    const data = JSON.parse(String(run.stdout));
    const duration = Number(data?.format?.duration);
    const parts = String(data?.streams?.find((/** @type {any} */ s) => s.codec_type === 'video')?.avg_frame_rate ?? '0/1').split('/');
    const rate = Number(parts[0]) / (Number(parts[1]) || 1);
    return { ok: true, duration, fps: rate > 0 && rate <= 240 ? rate : 30 };
  } catch (e) {
    return { ok: false, reason: String(/** @type {any} */ (e)?.message ?? e) };
  }
}

/** @type {Map<string, boolean>} */
let filterCache = new Map();
/** @param {string} name @param {string} [bin] */
export function hasFilter(name, bin = ffmpegBin()) {
  const key = `${bin}|${name}`;
  if (filterCache.has(key)) return filterCache.get(key);
  const run = spawnSync(bin, ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 15000 });
  const ok = run.status === 0 && !run.error && new RegExp(`(?:^|\\s)${name}\\s`, 'm').test(`${run.stdout ?? ''}\n${run.stderr ?? ''}`);
  filterCache.set(key, ok);
  return ok;
}

/**
 * Pure plan for one clip's effect settings: validate the target, derive the real FFmpeg chain and the exact film
 * ops (including restoring the original `src`/`time`/`speed` when disabled). Does not run FFmpeg or edit the film.
 * @param {any} value @param {any} input @param {{ at?: string, ffmpeg?: string, probe?: typeof probeClip }} [env]
 */
export function planClipEffectEdit(value, input = {}, env = {}) {
  const json = (/** @type {number} */ status, /** @type {unknown} */ body) => ({ status, .../** @type {any} */ (body) });
  const clipId = String(input?.clipId ?? '');
  const found = findClip(value, clipId);
  if (!found) return json(400, { ok: false, reason: 'NO_CLIP', message: '找不到该片段，请重新选中片段。' });
  const { clip, track, t } = found;
  const src = String(clip.src ?? '');
  if (track?.locked) return json(400, { ok: false, reason: 'TRACK_LOCKED', message: '该片段所在轨道已锁定，先解锁再调整特效。' });
  if (!VIDEO_EXT.test(src)) return json(400, { ok: false, reason: 'NOT_VIDEO', message: '片段级特效只作用于有画面的视频片段。' });
  const current = effectSpec(clip);
  const attrs = { ...(isRecord(clip.attrs) ? clip.attrs : {}) };

  const restoreOps = () => {
    const orig = current ?? {};
    const nextAttrs = { ...attrs };
    delete nextAttrs[EFFECT_ATTR];
    return [
      { op: 'props', edits: [
        { clip: clipId, prop: 'src', value: orig.originalSrc ?? src },
        { clip: clipId, prop: 'time', value: orig.originalTime ?? null },
        { clip: clipId, prop: 'speed', value: orig.originalSpeed ?? 1 },
      ] },
      { op: 'fields', clip: clipId, fields: { attrs: nextAttrs } },
    ];
  };

  if (input?.enabled === false) {
    if (!current) return json(200, { ok: true, changed: false, clipId, note: '该片段没有已启用的特效。' });
    return json(200, { ok: true, changed: true, clipId, enabled: false, ops: restoreOps(), note: '已关闭该片段特效，恢复原片段与时间线映射。' });
  }
  const options = isRecord(input?.effects) ? input.effects : {};
  const baseSrc = current?.originalSrc ?? src;
  const probe = env.probe ?? probeClip;
  const bin = env.ffmpeg ?? ffmpegBin();
  const minterpolateAvailable = hasFilter('minterpolate', bin);
  const plan = planClipEffects({ ...options, minterpolateAvailable, fps: num(options.fps) || 30 });
  if (!plan.chain.length) return json(400, { ok: false, reason: 'EMPTY_EFFECTS', message: '请至少打开一项特效或调整参数。' });

  const info = probe(env.at ? readable(env.at, baseSrc) : baseSrc);
  if (!info.ok) return json(422, { ok: false, reason: 'PROBE_FAILED', message: `无法读取真实视频参数：${info.reason}` });
  const duration = Number(info.duration);
  if (!(duration > 0) || duration > 600) return json(422, { ok: false, reason: 'DURATION_LIMIT', message: '片段级特效支持单段不超过 600 秒的真实素材；请先裁短再应用。' });

  const origTime = Array.isArray(current?.originalTime) ? current.originalTime : (Array.isArray(clip.time) ? clip.time : null);
  const origSpeed = num(current?.originalSpeed) > 0 ? num(current.originalSpeed) : (num(clip.speed) > 0 ? num(clip.speed) : 1);
  const s0 = Math.max(0, Math.min(origTime?.[0] ?? 0, duration));
  const s1 = Math.max(s0, Math.min(Number.isFinite(origTime?.[1]) ? origTime[1] : duration, duration));
  const srcSpan = s1 - s0;
  if (!(srcSpan > 0.05)) return json(422, { ok: false, reason: 'EMPTY_SPAN', message: '片段的取材长度为 0，无法烘焙特效。' });
  const filmDuration = r3(srcSpan / origSpeed);
  const slow = num(options.slowFactor) > 0 ? Math.min(1, Math.max(0.1, num(options.slowFactor))) : 1;
  const slowActive = options.opticalFlow === true && slow < 1;
  const consumed = slowActive ? srcSpan * slow : srcSpan;
  const factor = r3(slowActive ? origSpeed * slow : origSpeed);
  if (factor < 0.5 || factor > 2) {
    return json(422, { ok: false, reason: 'ATEMPO_RANGE', message: `该片段的有效变速 ${factor} 超出音频保真范围 0.5–2×，请调整速度或慢动作倍率。` });
  }
  // planClipEffects owns interpolation and its fallback. Supply lookahead at the
  // boundary without reading past the cut, then stop exactly on the output grid.
  const vf = [
    ...(slowActive ? ['tpad=stop_mode=clone:stop=2'] : []),
    ...plan.chain,
    `setpts=(PTS-STARTPTS)/${factor}`,
    'fps=30',
    ...(slowActive ? [`trim=end_frame=${Math.max(1, Math.round(filmDuration * 30))}`] : []),
  ].join(',');
  const af = factor === 1 ? 'asetpts=PTS-STARTPTS'
    : `atempo=${factor},asetpts=PTS-STARTPTS,apad=whole_dur=${filmDuration},atrim=duration=${filmDuration}`;
  const signature = createHash('sha256').update(JSON.stringify({ baseSrc, s0, s1, speed: origSpeed, options, vf, af, bin })).digest('hex').slice(0, 20);
  const derivedRel = `assets/bobbyfilm-clip-effects/${clipId.replace(/[^A-Za-z0-9_-]/g, '_')}-${signature}.mp4`;
  const spec = {
    enabled: true, options, originalSrc: baseSrc,
    ...(origTime ? { originalTime: origTime } : {}),
    ...(origSpeed !== 1 ? { originalSpeed: origSpeed } : {}),
    filter: vf, audioFilter: af, chain: plan.chain,
    applied: plan.applied,
    downgraded: plan.downgraded, opticalFlowClaimed: plan.opticalFlowClaimed,
    output: derivedRel, consumed: r3(consumed), filmDuration, bakedAt: new Date().toISOString(),
  };
  const ops = [
    { op: 'props', edits: [
      { clip: clipId, prop: 'src', value: derivedRel },
      { clip: clipId, prop: 'time', value: [0, filmDuration] },
      { clip: clipId, prop: 'speed', value: 1 },
    ] },
    { op: 'fields', clip: clipId, fields: { attrs: { ...attrs, [EFFECT_ATTR]: JSON.stringify(spec) } } },
  ];
  return json(200, {
    ok: true, changed: true, clipId, enabled: true,
    derivedRel, probe: { duration, fps: info.fps }, consumed: r3(consumed), filmDuration, factor,
    filter: vf, audioFilter: af, chain: spec.chain, applied: spec.applied,
    downgraded: spec.downgraded, opticalFlowClaimed: spec.opticalFlowClaimed,
    minterpolateAvailable, spec, ops,
    note: plan.note,
  });
}

/**
 * Run the real FFmpeg bake and commit the film edit. Returns the film edit result plus the bake evidence.
 * @param {string} at @param {any} value @param {any} body
 * @param {{ editFilm: (root: string, base: any, ops: any[], opts: any) => Promise<any>,
 *   ffmpeg?: string, probe?: typeof probeClip }} io
 */
export async function bakeClipEffects(at, value, body, io) {
  const plan = planClipEffectEdit(value, body, { ...io, at });
  if (!plan.ok) return plan;
  if (!plan.changed) return plan;
  const base = body?.base ?? null;
  if (plan.enabled === false) {
    const restored = await io.editFilm(at, base, plan.ops, { undo: true });
    return { ...plan, ops: undefined, ...restored };
  }
  const spec = /** @type {any} */ (plan.spec);
  const derived = readable(at, plan.derivedRel);
  if (!existsSync(derived)) {
    mkdirSync(dirname(derived), { recursive: true });
    const bin = io.ffmpeg ?? ffmpegBin();
    const src = readable(at, spec.originalSrc);
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', r3(spec.originalTime?.[0] ?? 0), '-t', r3(plan.consumed),
      '-i', src,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', plan.filter, '-af', plan.audioFilter,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      derived,
    ];
    const run = spawnSync(bin, args, { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
    if (run.status !== 0 || run.error) {
      return { ok: false, reason: 'FFMPEG_FAILED', message: `特效渲染失败：${String(run.stderr || run.error?.message || '').slice(-600)}` };
    }
  }
  const baked = await io.editFilm(at, base, plan.ops, { undo: true });
  return {
    ...plan, spec: undefined, ops: undefined,
    ...baked,
    bake: { output: plan.derivedRel, consumed: plan.consumed, filmDuration: plan.filmDuration, filter: plan.filter, audioFilter: plan.audioFilter, applied: plan.applied, downgraded: plan.downgraded, opticalFlowClaimed: plan.opticalFlowClaimed },
  };
}

/**
 * HTTP route on the film plugin: `POST /projects/:project/clip-effects`.
 * @param {any} req @param {any} res @param {string} at @param {any} body
 * @param {{ readFilm: (root: string) => Promise<any>, editFilm: (root: string, base: any, ops: any[], opts: any) => Promise<any>, revOf: (text: string) => string }} io
 */
export async function clipEffectsRoute(req, res, at, body, io) {
  const json = (/** @type {number} */ status, /** @type {unknown} */ value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
    return true;
  };
  const now = await io.readFilm(at);
  if (body?.base != null && body.base !== now.rev) return json(409, { ok: false, reason: 'CONFLICT', rev: now.rev, message: '工程已变，请重新点一次片段特效。' });
  if (!now.value) return json(400, { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' });
  const result = await bakeClipEffects(at, now.value, body, io);
  if (result.ok) result.undo = { rev: now.rev, text: now.text };
  return json(result.ok ? 200 : (result.status ?? 422), result);
}
