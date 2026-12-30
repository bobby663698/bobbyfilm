// @ts-check
/**
 * Real mask path and subject tracking (Codex §5): pen/polygon points, frame-by-frame template tracking on
 * decoded grayscale pixels (normalised cross-correlation), occlusion and off-screen handling with reacquisition,
 * manual corrections, and editable keyframes. This is pixel template matching, not semantic segmentation:
 * low-confidence frames are marked occluded for human review instead of inventing a position.
 */
import { spawnSync } from 'node:child_process';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const W = 128, H = 72;
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const clamp = (/** @type {number} */ n, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, n));
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Parse pen/polygon points (array of `{x,y}` or `[x,y]`, or an SVG `M ... L ... Z` path) into normalised points.
 * Coordinates in 0..1 are treated as normalised; larger values as pixels of the given frame size.
 * @param {any} input @param {number} [width] @param {number} [height]
 * @returns {{ ok: true, points: { x: number, y: number }[], bbox: { x: number, y: number, w: number, h: number }, normalised: true, closed: true } | { ok: false, reason: string }}
 */
export function parseMaskPath(input, width = W, height = H) {
  /** @type {Array<{ x: number, y: number }>} */
  let raw = [];
  if (Array.isArray(input)) {
    raw = input.map((p) => Array.isArray(p)
      ? { x: num(p[0]), y: num(p[1]) }
      : isRecord(p) ? { x: num(p.x), y: num(p.y) } : { x: NaN, y: NaN });
  } else if (typeof input === 'string') {
    const nums = (input.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) raw.push({ x: nums[i], y: nums[i + 1] });
  }
  const valid = raw.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length < 3) return { ok: false, reason: 'NEED_THREE_POINTS' };
  const normalised = valid.every((p) => Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1);
  const points = valid.map((p) => ({
    x: clamp(normalised ? p.x : p.x / width, 0, 1),
    y: clamp(normalised ? p.y : p.y / height, 0, 1),
  }));
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const bbox = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  if (bbox.w < 0.02 || bbox.h < 0.02) return { ok: false, reason: 'MASK_TOO_SMALL' };
  return { ok: true, points, bbox, normalised: true, closed: true };
}

/** Decode real grayscale frames at `fps` (128x72).
 * @param {string} file @param {number} fps
 * @returns {{ ok: true, frames: Buffer[], fps: number, width: number, height: number, duration: number } | { ok: false, reason: string }}
 */
export function decodeGrayFrames(file, fps = 4) {
  const rate = clamp(num(fps) > 0 ? fps : 4, 1, 10);
  const run = spawnSync(ffmpegBin(), [
    '-hide_banner', '-loglevel', 'error', '-i', file,
    '-vf', `fps=${rate},scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-',
  ], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 180000, windowsHide: true });
  if (run.error) return { ok: false, reason: String(run.error.message || run.error) };
  if (run.status !== 0) return { ok: false, reason: String((run.stderr ?? '').toString('utf8')).trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}` };
  const bytes = run.stdout ?? Buffer.alloc(0);
  const size = W * H;
  const count = Math.floor(bytes.length / size);
  if (!count) return { ok: false, reason: 'no decodable frames' };
  const frames = Array.from({ length: count }, (_, i) => bytes.subarray(i * size, (i + 1) * size));
  return { ok: true, frames, fps: rate, width: W, height: H, duration: r3(count / rate) };
}

/** @typedef {{ x: number, y: number, w: number, h: number }} MaskBox */
/** @param {Uint8Array} frame @param {MaskBox} bbox */
function templateOf(frame, bbox) {
  const x0 = clamp(Math.floor(bbox.x * W), 0, W - 2), y0 = clamp(Math.floor(bbox.y * H), 0, H - 2);
  const w = clamp(Math.ceil(bbox.w * W), 2, W - x0), h = clamp(Math.ceil(bbox.h * H), 2, H - y0);
  const stepX = Math.max(1, Math.ceil(w / 16)), stepY = Math.max(1, Math.ceil(h / 16));
  const xs = [], ys = [];
  for (let x = x0; x < x0 + w; x += stepX) xs.push(x);
  for (let y = y0; y < y0 + h; y += stepY) ys.push(y);
  const vals = [];
  for (const y of ys) for (const x of xs) vals.push(frame[y * W + x]);
  let mean = 0;
  for (const v of vals) mean += v;
  mean /= vals.length;
  let variance = 0;
  for (const v of vals) variance += (v - mean) ** 2;
  variance /= vals.length;
  return { x0, y0, w, h, xs, ys, vals, mean, variance, cx: x0 + w / 2, cy: y0 + h / 2 };
}

/**
 * @param {Uint8Array} frame @param {ReturnType<typeof templateOf>} tpl @param {number} dx @param {number} dy
 */
function matchAt(frame, tpl, dx, dy) {
  const n = tpl.vals.length;
  let diff = 0;
  for (let j = 0; j < tpl.ys.length; j++) {
    const y = tpl.ys[j] + dy;
    if (y < 0 || y >= H) return -1;
    for (let i = 0; i < tpl.xs.length; i++) {
      const x = tpl.xs[i] + dx;
      if (x < 0 || x >= W) return -1;
      diff += Math.abs(frame[y * W + x] - tpl.vals[j * tpl.xs.length + i]);
    }
  }
  return clamp(1 - diff / (n * 255), 0, 1);
}

/** @param {Uint8Array} frame @param {ReturnType<typeof templateOf>} tpl @param {number} radius */
function bestOffset(frame, tpl, radius) {
  let best = -1, bx = 0, by = 0;
  for (let oy = Math.max(-radius, -tpl.cy); oy <= Math.min(radius, H - tpl.cy); oy += 2) {
    for (let ox = Math.max(-radius, -tpl.cx); ox <= Math.min(radius, W - tpl.cx); ox += 2) {
      const score = matchAt(frame, tpl, ox, oy);
      if (score > best) { best = score; bx = ox; by = oy; }
    }
  }
  for (let oy = by - 1; oy <= by + 1; oy++) {
    for (let ox = bx - 1; ox <= bx + 1; ox++) {
      const score = matchAt(frame, tpl, ox, oy);
      if (score > best) { best = score; bx = ox; by = oy; }
    }
  }
  return { score: Math.max(0, best), dx: bx, dy: by };
}

/**
 * Track a real mask path across decoded frames. Returns per-frame states, editable keyframes, and a conservative
 * export expression. Never claims semantic segmentation; occlusion/offscreen/reacquisition are explicit.
 * @param {string} file @param {any} input
 */
export function trackMask(file, input = {}) {
  const path = parseMaskPath(input?.path ?? input?.points ?? input?.mask, W, H);
  if (!path.ok) return path;
  const decoded = decodeGrayFrames(file, input?.fps);
  if (!decoded.ok) return decoded;
  const radius = clamp(Math.round(num(input?.searchRadius) || 16), 2, 48);
  const threshold = clamp(num(input?.confidence) > 0 ? num(input.confidence) : 0.7, 0.1, 0.99);
  const stride = clamp(num(input?.keyframeSec) > 0 ? num(input.keyframeSec) : 0.5, 0.1, 5);
  const fixes = new Map();
  for (const f of (Array.isArray(input?.manualFixes) ? input.manualFixes : [])) {
    const t = num(f?.t), dx = num(f?.dx), dy = num(f?.dy);
    if (Number.isFinite(t) && Number.isFinite(dx) && Number.isFinite(dy)) {
      fixes.set(Math.round(t * decoded.fps), { dx, dy });
    }
  }
  const shiftedBox = (/** @type {number} */ ox, /** @type {number} */ oy) => ({
    x: path.bbox.x + ox / W, y: path.bbox.y + oy / H, w: path.bbox.w, h: path.bbox.h,
  });
  /** @type {any[]} */
  const keyframes = [];
  /** @type {any[]} */
  const states = [];
  let dx = 0, dy = 0, anchorFrame = decoded.frames[0], confidence = 1;
  let offscreen = false, occluded = false;
  for (let i = 0; i < decoded.frames.length; i++) {
    const frame = decoded.frames[i];
    const t = r3(i / decoded.fps);
    const manual = fixes.get(i);
    let reacquired = false;
    if (manual) {
      dx = manual.dx; dy = manual.dy; confidence = 1; occluded = false; offscreen = false;
      anchorFrame = frame; reacquired = true;
    } else {
      /* The template always follows the accumulated offset; otherwise a moving subject leaves its old box. */
      const tpl = templateOf(anchorFrame, shiftedBox(dx, dy));
      const step = bestOffset(frame, tpl, radius);
      confidence = r3(step.score);
      const cx = tpl.cx + step.dx, cy = tpl.cy + step.dy;
      if (offscreen) {
        if (step.score >= threshold && cx > 0 && cx < W && cy > 0 && cy < H) {
          offscreen = false; occluded = false; reacquired = true;
          dx += step.dx; dy += step.dy; anchorFrame = frame;
        }
      } else if (cx < -tpl.w || cx > W + tpl.w || cy < -tpl.h || cy > H + tpl.h) {
        offscreen = true; occluded = false;
      } else if (confidence < threshold) {
        occluded = true; /* hold last known position; do not jump */
      } else {
        dx += step.dx; dy += step.dy; occluded = false; anchorFrame = frame;
      }
    }
    const state = { t, dx, dy, confidence, occluded, offscreen, reacquired, manual: Boolean(manual) };
    states.push(state);
    const changed = i === 0 || occluded !== states[i - 1].occluded || offscreen !== states[i - 1].offscreen
      || reacquired || manual || t - keyframes.at(-1)?.t >= stride - 1e-6;
    if (changed) keyframes.push(state);
  }
  return {
    ok: true, file, path: path.points, bbox: path.bbox,
    fps: decoded.fps, frames: decoded.frames.length, duration: decoded.duration,
    radius, threshold, method: 'grayscale-template-sad',
    semanticSegmentation: false,
    keyframes, states,
    summary: {
      occludedFrames: states.filter((s) => s.occluded).length,
      offscreenFrames: states.filter((s) => s.offscreen).length,
      reacquired: states.filter((s) => s.reacquired).length,
      manualFixes: states.filter((s) => s.manual).length,
    },
    exportExpression: {
      x: `x+'${r3(dx)}'`, y: `y+'${r3(dy)}'`,
      note: '关键帧与位移表达式可导出；语义分割与 GUI 钢笔绘制未在此模块宣称实现',
      exportReady: false,
    },
  };
}
