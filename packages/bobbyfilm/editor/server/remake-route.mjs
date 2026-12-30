// @ts-check
/**
 * Remake (04): read a reference (a readable http(s) link or a local reference file inside the project), analyse
 * its shots at 0.5 s sampling with denser sampling around quick cuts, keep the result in `remake.json`, and build
 * an editable timeline using THIS project's assets only. Reference picture, sound and captions are never written
 * into the film. Every failure (restricted link, bad file, missing assets) returns the real reason.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readable } from './files.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';
import { autoColor } from './auto-color.mjs';
import { ffmpegBin } from './ffmpeg-bin.mjs';

export const REMAKE_FILE = 'remake.json';
/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
/** @param {any} res @param {number} status @param {unknown} body */
const jsonThenTrue = (res, status, body) => { json(res, status, body); return true; };

/** @param {unknown} url */
export function sourceKind(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  const s = url.trim();
  if (/^https?:\/\//i.test(s)) {
    try { const u = new URL(s); return u.hostname ? 'link' : null; } catch { return null; }
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(s) || /^[A-Za-z]:[\\/]/.test(s) || s.includes('..')) return null;
  return 'local';
}

/**
 * Validate and normalise a `remake.json` document. Times are in seconds unless `timeUnit` says `ms`;
 * `fps` is written alongside so a reader never guesses the project's frame rate.
 * @param {unknown} raw
 * @returns {{ ok: true, sourceUrl: string, sourceKind: string, assets: string[], fps: number, timeUnit: string, shots: any[], grade?: any, canvas?: any, cuts?: number[] } | { ok: false, reason: string }}
 */
export function parseRemake(raw) {
  if (!isRecord(raw)) return { ok: false, reason: 'INPUT' };
  const kind = sourceKind(raw.sourceUrl);
  if (!kind) return { ok: false, reason: 'BAD_SOURCE_URL' };
  const assets = Array.isArray(raw.assets) ? raw.assets.filter((a) => typeof a === 'string' && !a.includes('..') && !/^[A-Za-z]:[\\/]/.test(a)) : [];
  const fps = num(raw.fps) > 0 ? Math.min(120, num(raw.fps)) : 30;
  const unit = raw.timeUnit === 'ms' ? 'ms' : 's';
  const scale = unit === 'ms' ? 1000 : 1;
  const shots = Array.isArray(raw.shots) ? raw.shots.filter(isRecord).map((s) => {
    const start = num(s.start) / scale, end = num(s.end) / scale;
    if (!(end > start) || start < 0) return null;
    return {
      start: r3(start), end: r3(end),
      shotType: typeof s.shotType === 'string' ? s.shotType.slice(0, 40) : 'unknown',
      motion: typeof s.motion === 'string' ? s.motion.slice(0, 40) : 'unknown',
      palette: Array.isArray(s.palette) ? s.palette.filter((p) => typeof p === 'string' && /^#[0-9a-f]{6}$/i.test(p)).slice(0, 6) : [],
      pace: num(s.pace) > 0 ? r3(num(s.pace)) : r3(1 / (end - start)),
      ...(isRecord(s.composition) ? { composition: s.composition } : {}),
      ...(isRecord(s.subtitleLayout) ? { subtitleLayout: s.subtitleLayout } : {}),
      ...(isRecord(s.grade) ? { grade: s.grade } : {}),
    };
  }).filter(Boolean) : [];
  return {
    ok: true, sourceUrl: raw.sourceUrl.trim(), sourceKind: kind, assets, fps, timeUnit: unit, shots,
    ...(isRecord(raw.grade) ? { grade: raw.grade } : {}),
    ...(isRecord(raw.canvas) ? { canvas: raw.canvas } : {}),
    ...(Array.isArray(raw.cuts) ? { cuts: raw.cuts.filter((c) => Number.isFinite(num(c))).map(num) } : {}),
  };
}

/**
 * Derive shot descriptions from real 0.5 s RGB samples and scene cut times. `frames` are `{ t, luma, sat,
 * hue, motion }` computed from the decoded picture; nothing is invented when there is no sample.
 * @param {readonly { t: number, luma: number, sat: number, hue: number, motion: number, zones?: number[], bottomLuma?: number, bottomContrast?: number }[]} samples
 * @param {readonly number[]} [cuts]
 */
export function shotsFromSamples(samples, cuts = []) {
  if (!samples.length) return { ok: true, shots: [], sampled: 0 };
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const bounds = [...new Set([sorted[0].t, ...cuts.filter((t) => t > sorted[0].t), (sorted.at(-1)?.t ?? 0) + 0.5])].sort((a, b) => a - b);
  const shots = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i], to = bounds[i + 1];
    const inside = sorted.filter((s) => s.t >= from && s.t < to);
    if (!inside.length) continue;
    const avg = (/** @type {(s: typeof sorted[number]) => number} */ f) => inside.reduce((a, s) => a + f(s), 0) / inside.length;
    const luma = avg((s) => s.luma), sat = avg((s) => s.sat), motion = avg((s) => s.motion);
    const hue = avg((s) => s.hue);
    const withZones = inside.filter((s) => Array.isArray(s.zones) && s.zones.length === 9);
    const hueHex = (/** @type {number} */ h) => {
      const c = 0.45, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = luma - c / 2;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v + m)) * 255).toString(16).padStart(2, '0')).join('');
    };
    const dur = to - from;
    /* Composition: 3×3 luminance centroid from decoded 64×64 frames (no invented face/object recognition). */
    const composition = withZones.length ? (() => {
      const z = Array.from({ length: 9 }, (_, i) => withZones.reduce((a, s) => a + (s.zones?.[i] ?? 0), 0) / withZones.length);
      let cx = 0, cy = 0, total = 0;
      for (let i = 0; i < 9; i++) { cx += (i % 3 + 0.5) * z[i]; cy += (Math.floor(i / 3) + 0.5) * z[i]; total += z[i]; }
      return {
        centroid: [r3(total ? cx / total / 3 : 0.5), r3(total ? cy / total / 3 : 0.5)],
        dominant: ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'][z.indexOf(Math.max(...z))],
        zones: z.map(r3),
      };
    })() : null;
    /* Subtitle safe area: bottom quarter luminance + contrast from the same decoded frames. */
    const subtitleLayout = withZones.length ? (() => {
      const bl = withZones.reduce((a, s) => a + (s.bottomLuma ?? 0), 0) / withZones.length;
      const bc = withZones.reduce((a, s) => a + (s.bottomContrast ?? 0), 0) / withZones.length;
      return {
        bottomLuma: r3(bl), bottomContrast: r3(bc),
        safe: bl < 0.72 && bc < 0.28,
        textColor: bl > 0.58 ? '#111111' : '#ffffff',
        outline: bl > 0.58 ? 'none' : '2px rgba(0,0,0,0.65)',
      };
    })() : null;
    shots.push({
      start: r3(from), end: r3(to),
      /* only coarse, documented inferences from measured samples — never claim face or object recognition */
      shotType: dur >= 3 ? 'long' : dur <= 0.6 ? 'quick' : 'medium',
      motion: motion > 0.18 ? 'fast' : motion > 0.05 ? 'steady' : 'still',
      palette: [hueHex(hue), `#${Math.round(luma * 255).toString(16).padStart(2, '0').repeat(3)}`],
      pace: r3(1 / Math.max(0.1, dur)),
      sampled: inside.length,
      ...(composition ? { composition } : {}),
      ...(subtitleLayout ? { subtitleLayout } : {}),
      grade: autoColor({
        measured: { luma, sat, contrast: subtitleLayout?.bottomContrast ?? 0.1, warmth: hue > 60 && hue < 180 ? 0.15 : -0.05 },
        target: { luma: 0.52, sat: 0.36, contrast: 0.14, warmth: 0 },
      }),
    });
  }
  const mean = (/** @type {(s: typeof sorted[number]) => number} */ f) => sorted.reduce((a, s) => a + f(s), 0) / sorted.length;
  const stats = {
    luma: r3(mean((s) => s.luma)), sat: r3(mean((s) => s.sat)),
    contrast: r3(mean((s) => s.bottomContrast ?? 0.1)),
    warmth: r3(mean((s) => s.hue) / 360 - 0.5),
    motion: r3(mean((s) => s.motion)),
  };
  const grade = autoColor({ measured: stats, target: { luma: 0.52, sat: 0.36, contrast: 0.14, warmth: 0 } });
  return { ok: true, shots, sampled: sorted.length, stats, grade };
}

/** @typedef {{ t: number, luma: number, sat: number, hue: number, motion: number, zones?: number[], bottomLuma?: number, bottomContrast?: number }} SampleRow */

/** Decode real RGB frames at 0.5 s from a local reference video or still image via FFmpeg (64×64 thumbnails).
 * @param {string} file @param {string} [ffmpeg] @param {{ still?: boolean }} [opts]
 * @returns {{ ok: true, samples: SampleRow[], duration: number } | { ok: false, reason: string }}
 */
export function sampleReference(file, ffmpeg = ffmpegBin(), opts = {}) {
  const still = opts?.still === true;
  const args = still
    ? ['-hide_banner', '-loglevel', 'error', '-loop', '1', '-t', '0.5', '-i', file, '-vf', 'fps=2,scale=64:64,format=rgb24', '-f', 'rawvideo', '-']
    : ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'fps=2,scale=64:64,format=rgb24', '-f', 'rawvideo', '-'];
  const run = spawnSync(ffmpeg, args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 180000 });
  if (run.error) return { ok: false, reason: String(run.error.message || run.error) };
  if (run.status !== 0) return { ok: false, reason: String((run.stderr ?? '').toString('utf8')).trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}` };
  const bytes = run.stdout ?? Buffer.alloc(0);
  const size = 64 * 64 * 3;
  const count = Math.floor(bytes.length / size);
  if (!count) return { ok: false, reason: 'no decodable frames' };
  /** @type {SampleRow[]} */
  const samples = [];
  let prev = null;
  for (let i = 0; i < count; i++) {
    const off = i * size;
    let r = 0, g = 0, b = 0, diff = 0;
    const zone = Array(9).fill(0), zoneN = Array(9).fill(0);
    let bottom = 0, bottomSq = 0, bottomN = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const p = (y * 64 + x) * 3;
        const R = bytes[off + p], G = bytes[off + p + 1], B = bytes[off + p + 2];
        r += R; g += G; b += B;
        if (prev) diff += Math.abs(R - prev[p]) + Math.abs(G - prev[p + 1]) + Math.abs(B - prev[p + 2]);
        const yv = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255;
        const zi = Math.min(2, Math.floor(y / 22)) * 3 + Math.min(2, Math.floor(x / 22));
        zone[zi] += yv; zoneN[zi]++;
        if (y >= 48) { bottom += yv; bottomSq += yv * yv; bottomN++; }
      }
    }
    const n = size / 3;
    const zones = zone.map((v, i) => r3(v / zoneN[i]));
    const bottomMean = bottom / bottomN;
    const bottomContrast = Math.sqrt(Math.max(0, bottomSq / bottomN - bottomMean * bottomMean));
    r /= n; g /= n; b /= n;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const sat = max > 0 ? (max - min) / max : 0;
    let hue = 0;
    if (max > min) {
      if (max === r) hue = 60 * (((g - b) / (max - min)) % 6);
      else if (max === g) hue = 60 * ((b - r) / (max - min) + 2);
      else hue = 60 * ((r - g) / (max - min) + 4);
      if (hue < 0) hue += 360;
    }
    samples.push({
      t: r3(i / 2), luma: r3(luma), sat: r3(sat), hue: r3(hue), motion: r3(prev ? diff / (size * 255) : 0),
      zones, bottomLuma: r3(bottomMean), bottomContrast: r3(bottomContrast),
    });
    prev = bytes.subarray(off, off + size);
  }
  return { ok: true, samples, duration: r3(count / 2) };
}

/**
 * Real scene-cut detection from the decoded picture (FFmpeg `select=gt(scene,0.25),showinfo`), plus motion spikes
 * from the 0.5 s RGB samples for quick cuts. Falls back to sample spikes when showinfo is unavailable.
 * @param {string} file @param {string} ffmpeg
 * @param {readonly { t: number, motion: number }[]} [samples]
 */
export function detectSceneCuts(file, ffmpeg = ffmpegBin(), samples = []) {
  const run = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'info', '-i', file,
    '-vf', "select='gt(scene,0.25)',showinfo", '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180000 });
  const cuts = new Set();
  const text = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  for (const m of text.matchAll(/pts_time:(\d+(?:\.\d+)?)/g)) {
    const t = Number(m[1]);
    if (Number.isFinite(t) && t > 0) cuts.add(r3(t));
  }
  /* Motion spikes catch quick cuts that scene scores miss (hard cuts between similar palette frames). */
  const motions = samples.map((s) => s.motion).filter((v) => Number.isFinite(v));
  const mean = motions.length ? motions.reduce((a, b) => a + b, 0) / motions.length : 0;
  const sorted = [...motions].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const threshold = Math.max(0.12, mean + 0.08, median * 2.4);
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].motion >= threshold && samples[i].motion > samples[i - 1].motion * 1.4) cuts.add(samples[i].t);
  }
  return [...cuts].sort((a, b) => a - b);
}

/** Normalised project-relative path and basename for duplicate-reference detection. */
const mediaKey = (/** @type {unknown} */ p) => String(p ?? '').replace(/\\/g, '/').toLowerCase().replace(/^\.?\//, '').replace(/\?.*$/, '');
const baseKey = (/** @type {unknown} */ p) => mediaKey(p).split('/').at(-1) ?? '';
/** Whether an asset is the reference itself or a duplicate copy of it (same path, same basename, or same file key). */
/** @param {unknown} asset @param {unknown} reference @param {Record<string, string> | null} [keys] */
export function isReferenceCopy(asset, reference, keys = null) {
  if (!reference) return false;
  const a = mediaKey(asset), r = mediaKey(reference);
  if (a === r) return true;
  const ka = isRecord(keys) ? keys[String(asset)] : null, kr = isRecord(keys) ? keys[String(reference)] : null;
  if (ka && kr && ka === kr) return true;
  return baseKey(asset) === baseKey(reference) && Boolean(baseKey(asset));
}
/** The `--fx-*` declarations of a measured grade, ready for a clip's `style`. */
export const gradeStyle = (/** @type {any} */ grade) => isRecord(grade?.css)
  ? Object.entries(grade.css).map(([k, v]) => `${k}: ${v}`).join('; ')
  : null;

/**
 * Build an editable film from the reference's shot plan using ONLY this project's assets.
 * The reference and its duplicate copies are excluded before clips are chosen; reference picture, sound and
 * captions are never referenced. Measured rhythm, composition and colour are carried into the editable clips.
 * @param {ReturnType<typeof parseRemake>} remake
 * @param {{ assets?: readonly string[], fps?: number, exclude?: readonly string[], fileKeys?: Record<string, string> | null, canvas?: { w: number, h: number, fps?: number } }} how
 */
export function planRemakeTimeline(remake, how = {}) {
  if (!remake.ok) return remake;
  const candidates = (Array.isArray(how.assets) ? how.assets : remake.assets)
    .filter((a) => typeof a === 'string' && !a.includes('..') && !/^[A-Za-z]:[\\/]/.test(a));
  const exclude = [remake.sourceUrl, ...(Array.isArray(how.exclude) ? how.exclude : [])].filter((s) => typeof s === 'string' && s.trim());
  const excludedAssets = candidates.filter((a) => exclude.some((r) => isReferenceCopy(a, r, how.fileKeys ?? null)));
  const excluded = new Set(excludedAssets);
  const assets = candidates.filter((a) => !excluded.has(a));
  if (!assets.length) return { ok: false, reason: 'NO_PROJECT_ASSETS', excludedAssets };
  const fps = num(how.fps) > 0 ? num(how.fps) : remake.fps;
  const shots = remake.shots.length ? remake.shots : [{ start: 0, end: 5, pace: 0.2 }];
  const totalRef = Math.max(0.1, shots.reduce((a, s) => a + (s.end - s.start), 0));
  const clips = [];
  let at = 0;
  for (const [i, s] of shots.entries()) {
    const share = (s.end - s.start) / totalRef;
    const dur = Math.max(1 / fps, r3(share * totalRef));
    const src = assets[i % assets.length];
    const style = gradeStyle(s.grade);
    clips.push({
      src, at: r3(at), time: [0, dur], speed: 1, shotType: s.shotType, pace: s.pace,
      ...(style ? { style, grade: s.grade.eq } : {}),
      ...(s.composition ? { composition: s.composition } : {}),
      ...(s.subtitleLayout ? { subtitleLayout: s.subtitleLayout } : {}),
    });
    at += dur;
  }
  const usedReference = clips.some((c) => exclude.some((r) => isReferenceCopy(c.src, r, how.fileKeys ?? null)));
  return {
    ok: true, fps, clips, duration: r3(at), assets, excludedAssets,
    canvas: how.canvas ?? remake.canvas ?? null,
    grade: remake.grade ?? null,
    style: gradeStyle(remake.grade),
    referenceMediaUsed: usedReference,
    referenceExcluded: excludedAssets.length > 0,
    audioFromReference: false, captionsFromReference: false,
    note: '只借用参考片的镜头节奏、构图与配色信息；参考片及其副本已排除，画面、声音、字幕都来自本项目素材',
  };
}

/** @param {string} root */
const remakePath = (root) => join(root, REMAKE_FILE);
const MAX_REMOTE_REFERENCE = 200 * 1024 * 1024;
/**
 * Download a readable http(s) reference into the project's own assets so the rest of the analysis uses one local path.
 * Restricted links, oversized or non-video responses return the real reason instead of pretending success.
 * @param {string} url @param {string} root
 */
/** @param {string} url @param {string} root @returns {Promise<{ ok: true, src: string, path: string, bytes: number } | { ok: false, reason: string, message?: string }>} */
export async function downloadReference(url, root) {
  if (sourceKind(url) !== 'link') return { ok: false, reason: 'BAD_SOURCE_URL' };
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'follow' });
    if (!response.ok) return { ok: false, reason: 'LINK_NOT_DOWNLOADED', message: `参考链接返回 HTTP ${response.status}` };
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_REMOTE_REFERENCE) return { ok: false, reason: 'LINK_TOO_LARGE', message: '参考视频超过 200 MB 上限' };
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_REMOTE_REFERENCE) return { ok: false, reason: 'LINK_TOO_LARGE', message: '参考视频超过 200 MB 上限' };
    if (bytes.length < 1024) return { ok: false, reason: 'LINK_NOT_DOWNLOADED', message: '下载内容不是可解码的视频' };
    const name = `_remake-reference-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.mp4`;
    const path = `assets/${name}`;
    const abs = readable(root, path);
    await mkdir(dirname(abs), { recursive: true });
    await writeAtomic(abs, bytes);
    return { ok: true, path, src: abs, bytes: bytes.length };
  } catch (e) {
    return { ok: false, reason: 'LINK_NOT_DOWNLOADED', message: String(/** @type {any} */ (e)?.message ?? e) };
  }
}

/** @param {string} root @returns {Promise<ReturnType<typeof parseRemake>>} */
export async function readRemake(root) {
  try { return parseRemake(JSON.parse(await readFile(remakePath(root), 'utf8'))); }
  catch { return { ok: false, reason: 'NO_REMAKE' }; }
}

/**
 * HTTP route on a project's own origin:
 *   GET  /api/remake               → read remake.json
 *   POST /api/remake               → validate and write remake.json
 *   POST /api/remake/analyze       → { path } local reference video, 0.5 s sampling + denser cut sampling
 *   POST /api/remake/timeline      → { assets?, fps? } returns editable clips from project assets only
 * @param {any} req @param {any} res @param {string} root @param {string} rest
 */
export async function remakeRoute(req, res, root, rest) {
  if (rest !== 'remake' && !rest.startsWith('remake/')) return false;
  const parts = rest.split('/').filter(Boolean);
  if (parts.length === 1) {
    if (req.method === 'GET') return jsonThenTrue(res, 200, await readRemake(root));
    if (req.method === 'POST') {
      const body = await readJson(req);
      const doc = parseRemake(body);
      if (!doc.ok) throw new HttpError(422, doc.reason);
      await mkdir(dirname(remakePath(root)), { recursive: true });
      await writeAtomic(remakePath(root), `${JSON.stringify(doc, null, 2)}\n`);
      return jsonThenTrue(res, 200, doc);
    }
  }
  if (parts[1] === 'analyze' && parts.length === 2 && req.method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
    let src, sourceUrl;
    if (typeof body.path === 'string') {
      src = readable(root, body.path);
      sourceUrl = body.path;
    } else if (sourceKind(body.sourceUrl) === 'link') {
      const got = await downloadReference(String(body.sourceUrl).trim(), root);
      if (!got.ok) return jsonThenTrue(res, 422, got);
      src = got.src;
      sourceUrl = got.path;
    } else throw new HttpError(400, 'path: a local reference video inside the project');
    const sampled = sampleReference(String(src ?? ''));
    if (!sampled.ok) throw new HttpError(422, sampled.reason);
    const explicit = Array.isArray(body.cuts) ? body.cuts.map(Number).filter((t) => Number.isFinite(t)) : null;
    const cuts = explicit ?? detectSceneCuts(String(src ?? ''), ffmpegBin(), sampled.samples);
    const shots = shotsFromSamples(sampled.samples, cuts);
    const doc = parseRemake({
      sourceUrl,
      assets: Array.isArray(body.assets) ? body.assets : [],
      fps: num(body.fps) > 0 ? num(body.fps) : 30,
      timeUnit: 's', shots: shots.shots, grade: shots.grade, cuts,
      ...(isRecord(body.canvas) ? { canvas: body.canvas } : {}),
    });
    if (!doc.ok) throw new HttpError(422, doc.reason);
    await mkdir(dirname(remakePath(root)), { recursive: true });
    await writeAtomic(remakePath(root), `${JSON.stringify(doc, null, 2)}\n`);
    return jsonThenTrue(res, 200, { ...doc, sampled: shots.sampled, stats: shots.stats, cuts, autoDetected: !explicit });
  }
  if (parts[1] === 'timeline' && parts.length === 2 && req.method === 'POST') {
    const body = await readJson(req);
    const doc = await readRemake(root);
    if (!doc.ok) throw new HttpError(422, 'NO_REMAKE');
    const plan = planRemakeTimeline(doc, {
      assets: Array.isArray(body?.assets) ? body.assets : [],
      fps: num(body?.fps) || undefined,
      exclude: Array.isArray(body?.exclude) ? body.exclude : [],
      fileKeys: isRecord(body?.fileKeys) ? body.fileKeys : null,
      canvas: isRecord(body?.canvas) ? body.canvas : undefined,
    });
    if (!plan.ok) throw new HttpError(422, String(plan.reason ?? 'NO_PLAN'));
    return jsonThenTrue(res, 200, plan);
  }
  return false;
}
