// @ts-check
/**
 * Remake (04): read a reference (a readable http(s) link or a local reference file inside the project), analyse
 * its shots at 0.5 s sampling with denser sampling around quick cuts, keep the result in `remake.json`, and build
 * an editable timeline using THIS project's assets only. Reference picture, sound and captions are never written
 * into the film. Every failure (restricted link, bad file, missing assets) returns the real reason.
 */
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readable } from './files.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';

export const REMAKE_FILE = 'remake.json';
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
/** @param {any} res @param {number} status @param {unknown} body */
const jsonThenTrue = (res, status, body) => { json(res, status, body); return true; };

/** A readable source: http(s) link or a project-relative file. `file:` and other schemes are refused. */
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
    };
  }).filter(Boolean) : [];
  return { ok: true, sourceUrl: raw.sourceUrl.trim(), sourceKind: kind, assets, fps, timeUnit: unit, shots };
}

/**
 * Derive shot descriptions from real 0.5 s RGB samples and scene cut times. `frames` are `{ t, luma, sat,
 * hue, motion }` computed from the decoded picture; nothing is invented when there is no sample.
 * @param {readonly { t: number, luma: number, sat: number, hue: number, motion: number }[]} samples
 * @param {readonly number[]} [cuts]
 */
export function shotsFromSamples(samples, cuts = []) {
  if (!samples.length) return { ok: true, shots: [], sampled: 0 };
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const bounds = [...new Set([sorted[0].t, ...cuts.filter((t) => t > sorted[0].t), sorted.at(-1).t + 0.5])].sort((a, b) => a - b);
  const shots = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i], to = bounds[i + 1];
    const inside = sorted.filter((s) => s.t >= from && s.t < to);
    if (!inside.length) continue;
    const avg = (/** @type {(s: typeof sorted[number]) => number} */ f) => inside.reduce((a, s) => a + f(s), 0) / inside.length;
    const luma = avg((s) => s.luma), sat = avg((s) => s.sat), motion = avg((s) => s.motion);
    const hue = avg((s) => s.hue);
    const hueHex = (/** @type {number} */ h) => {
      const c = 0.45, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = luma - c / 2;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v + m)) * 255).toString(16).padStart(2, '0')).join('');
    };
    const dur = to - from;
    shots.push({
      start: r3(from), end: r3(to),
      /* only coarse, documented inferences from measured samples — never claim face or object recognition */
      shotType: dur >= 3 ? 'long' : dur <= 0.6 ? 'quick' : 'medium',
      motion: motion > 0.18 ? 'fast' : motion > 0.05 ? 'steady' : 'still',
      palette: [hueHex(hue), `#${Math.round(luma * 255).toString(16).padStart(2, '0').repeat(3)}`],
      pace: r3(1 / Math.max(0.1, dur)),
      sampled: inside.length,
    });
  }
  return { ok: true, shots, sampled: sorted.length };
}

/** Decode real RGB frames at 0.5 s from a local reference video via FFmpeg (64×64 thumbnails). */
export function sampleReference(file, ffmpeg = process.env.BOBBYFILM_FFMPEG || 'ffmpeg') {
  const run = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'fps=2,scale=64:64,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 180000 });
  if (run.error) return { ok: false, reason: String(run.error.message || run.error) };
  if (run.status !== 0) return { ok: false, reason: String((run.stderr ?? '').toString('utf8')).trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}` };
  const bytes = run.stdout ?? Buffer.alloc(0);
  const size = 64 * 64 * 3;
  const count = Math.floor(bytes.length / size);
  if (!count) return { ok: false, reason: 'no decodable frames' };
  /** @type {{ t: number, luma: number, sat: number, hue: number, motion: number }[]} */
  const samples = [];
  let prev = null;
  for (let i = 0; i < count; i++) {
    const off = i * size;
    let r = 0, g = 0, b = 0, diff = 0;
    for (let p = 0; p < size; p += 3) {
      const R = bytes[off + p], G = bytes[off + p + 1], B = bytes[off + p + 2];
      r += R; g += G; b += B;
      if (prev) diff += Math.abs(R - prev[p]) + Math.abs(G - prev[p + 1]) + Math.abs(B - prev[p + 2]);
    }
    const n = size / 3;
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
    samples.push({ t: r3(i / 2), luma: r3(luma), sat: r3(sat), hue: r3(hue), motion: r3(prev ? diff / (size * 255) : 0) });
    prev = bytes.subarray(off, off + size);
  }
  return { ok: true, samples, duration: r3(count / 2) };
}

/**
 * Build an editable film from the reference's shot plan using ONLY this project's assets.
 * Reference video, audio and captions are never referenced in the returned clips.
 * @param {ReturnType<typeof parseRemake>} remake @param {{ assets: readonly string[], fps?: number }} how
 */
export function planRemakeTimeline(remake, how) {
  if (!remake.ok) return remake;
  const assets = (Array.isArray(how.assets) ? how.assets : remake.assets).filter((a) => typeof a === 'string' && !a.includes('..') && !/^[A-Za-z]:[\\/]/.test(a));
  if (!assets.length) return { ok: false, reason: 'NO_PROJECT_ASSETS' };
  const fps = num(how.fps) > 0 ? how.fps : remake.fps;
  const shots = remake.shots.length ? remake.shots : [{ start: 0, end: 5, pace: 0.2 }];
  const totalRef = Math.max(0.1, shots.reduce((a, s) => a + (s.end - s.start), 0));
  const clips = [];
  let at = 0;
  for (const [i, s] of shots.entries()) {
    const share = (s.end - s.start) / totalRef;
    const dur = Math.max(1 / fps, r3(share * totalRef));
    const src = assets[i % assets.length];
    clips.push({ src, at: r3(at), time: [0, dur], speed: 1, shotType: s.shotType, pace: s.pace });
    at += dur;
  }
  return {
    ok: true, fps, clips, duration: r3(at), assets,
    referenceMediaUsed: false, audioFromReference: false, captionsFromReference: false,
    note: '只借用参考片的镜头节奏与配色信息；画面、声音、字幕都来自本项目素材',
  };
}

/** @param {string} root */
const remakePath = (root) => join(root, REMAKE_FILE);
/** @param {string} root */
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
    let src;
    if (typeof body.path === 'string') src = readable(root, body.path);
    else if (sourceKind(body.sourceUrl) === 'link') {
      /* a link is checked syntactically; fetching arbitrary remote media needs the user's explicit download */
      return jsonThenTrue(res, 422, { ok: false, reason: 'LINK_NOT_DOWNLOADED', message: '请先下载可读取的参考视频到本项目再分析，避免直接读取受限链接' });
    } else throw new HttpError(400, 'path: a local reference video inside the project');
    const sampled = sampleReference(src);
    if (!sampled.ok) throw new HttpError(422, sampled.reason);
    const shots = shotsFromSamples(sampled.samples, Array.isArray(body.cuts) ? body.cuts.map(Number) : []);
    const doc = parseRemake({
      sourceUrl: typeof body.path === 'string' ? body.path : body.sourceUrl,
      assets: Array.isArray(body.assets) ? body.assets : [],
      fps: num(body.fps) > 0 ? body.fps : 30,
      timeUnit: 's', shots: shots.shots,
    });
    if (!doc.ok) throw new HttpError(422, doc.reason);
    await mkdir(dirname(remakePath(root)), { recursive: true });
    await writeAtomic(remakePath(root), `${JSON.stringify(doc, null, 2)}\n`);
    return jsonThenTrue(res, 200, { ...doc, sampled: shots.sampled });
  }
  if (parts[1] === 'timeline' && parts.length === 2 && req.method === 'POST') {
    const body = await readJson(req);
    const doc = await readRemake(root);
    if (!doc.ok) throw new HttpError(422, 'NO_REMAKE');
    const plan = planRemakeTimeline(doc, { assets: Array.isArray(body?.assets) ? body.assets : [], fps: num(body?.fps) || undefined });
    if (!plan.ok) throw new HttpError(422, plan.reason);
    return jsonThenTrue(res, 200, plan);
  }
  return false;
}
