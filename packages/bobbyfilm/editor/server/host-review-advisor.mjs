// @ts-check
/**
 * Host footage review advisor: evidence-only suggestions for the rough-cut and screening entry.
 *
 * Port of the independent host_v1 rules (advisor.py / motion.py / cue_proposals.py / signals.py) into
 * dependency-free product code: no hard-coded file names, drives, conclusions or cut points, and no
 * dependency on the local acceptance directory. Every item is a review/protect hint with
 * `allowAutoCut: false`; nothing here writes media, captions or project state.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const FPS = 10, W = 144, H = 256;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const clamp = (/** @type {number} */ n, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, n));
const isRec = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/** @param {string} file */
export function sha256File(file) {
  const fd = openSync(file, 'r'), chunk = Buffer.allocUnsafe(1024 * 1024), hash = createHash('sha256');
  try {
    for (let n; (n = readSync(fd, chunk, 0, chunk.length, null));) hash.update(chunk.subarray(0, n));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}
/** @param {string | Buffer} data */
export function sha256Data(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** @param {string} file */
export function probeMedia(file) {
  const ffprobe = ffmpegBin().replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');
  const r = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', file],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 60_000 });
  if (r.status !== 0 || r.error) return { ok: false, reason: String(r.error?.message ?? r.stderr ?? ffprobe) };
  const d = JSON.parse(r.stdout || '{}');
  const streams = Array.isArray(d.streams) ? d.streams : [];
  const v = streams.find((/** @type {any} */ s) => s.codec_type === 'video');
  const a = streams.find((/** @type {any} */ s) => s.codec_type === 'audio');
  return {
    ok: true,
    meta: {
      duration: Number(d.format?.duration) || 0,
      width: Number(v?.width) || 0, height: Number(v?.height) || 0,
      video: v?.codec_name ?? null, audio: a ? 1 : 0, audioCodec: a?.codec_name ?? null,
    },
  };
}

/** @param {boolean[]} mask */
function runs(mask) {
  /** @type {number[][]} */
  const out = [];
  let start = -1;
  for (let i = 0; i <= mask.length; i++) {
    const on = i < mask.length && mask[i];
    if (on && start < 0) start = i;
    else if (!on && start >= 0) { out.push([start, i]); start = -1; }
  }
  return out;
}
/** @param {number[]} a @param {number} p */
function percentile(a, p) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[clamp(Math.floor((s.length - 1) * p), 0, s.length - 1)];
}
/** @param {number[]} a */
function median(a) {
  return percentile(a, 0.5);
}

/**
 * Real 20 ms RMS blocks from the input's own mono PCM. Detects isolated opening bursts and quiet spans;
 * never identifies words or slate.
 * @param {string} file
 */
export function analyzeAudio(file) {
  const r = spawnSync(ffmpegBin(), ['-nostdin', '-v', 'error', '-threads', '2', '-i', file,
    '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
  { maxBuffer: 256 * 1024 * 1024, timeout: 300_000 });
  if (r.status !== 0 || r.error) return { ok: false, reason: String(r.error?.message ?? 'audio decode failed') };
  const pcm = r.stdout ?? Buffer.alloc(0);
  const count = Math.floor(pcm.length / 640);
  if (count < 10) return { ok: true, duration: r3(pcm.length / 32000), early: [], quiet: [], rms_threshold_dbfs: null };
  /** @type {number[]} */
  const db = [];
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let j = 0; j < 320; j++) {
      const v = pcm.readInt16LE(i * 640 + j * 2);
      sum += v * v;
    }
    db.push(20 * Math.log10(1e-6 + Math.sqrt(sum / 320) / 32768));
  }
  const limit = clamp(Math.max(percentile(db, 0.15) + 6, percentile(db, 0.9) - 15), -56, -30);
  let on = db.map((x) => x > limit);
  for (const [a, b] of runs(on.map((x) => !x))) if (a > 0 && b < on.length && b - a <= 4) for (let i = a; i < b; i++) on[i] = true;
  for (const [a, b] of runs(on)) if (b - a < 3) for (let i = a; i < b; i++) on[i] = false;
  const onRuns = runs(on);
  /** @type {Array<{ start: number, end: number, next: number }>} */
  const early = [];
  for (const [a, b] of onRuns) {
    if (a > 50 || b - a < 5 || b - a > 39) continue;
    const nxt = onRuns.find(([s, e]) => s > b && e - s >= 8)?.[0];
    if (nxt !== undefined && nxt - b >= 10 && nxt < 160) {
      early.push({ start: a / 50, end: b / 50, next: nxt / 50 });
    }
  }
  const quiet = runs(on.map((x) => !x)).filter(([a, b]) => b - a >= 55).map(([a, b]) => [r3(a / 50), r3(b / 50)]);
  return { ok: true, duration: r3(pcm.length / 32000), early, quiet, rms_threshold_dbfs: r3(limit) };
}

/** @param {Uint8Array} buf */
function toGray(buf) {
  const out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) {
    const p = i * 3;
    out[i] = 0.114 * buf[p] + 0.587 * buf[p + 1] + 0.299 * buf[p + 2];
  }
  return out;
}
/**
 * Sparse forward/backward block match on a 144x256 grayscale frame pair, with a round-trip check
 * to suppress global camera pan. Mirrors motion.py's stabilised local vertical velocity estimate.
 * @param {Float32Array} prev @param {Float32Array} curr
 */
function localFlow(prev, curr) {
  /** @type {number[][]} */
  const xy = [];
  /** @type {number[]} */
  const dy = [];
  /** @type {number[]} */
  const dx = [];
  const search = 5, half = 3;
  const errorAt = (/** @type {Float32Array} */ ref, /** @type {Float32Array} */ mov, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ px, /** @type {number} */ py) => {
    let err = 0, n = 0;
    for (let oy = -half; oy <= half; oy += 2) {
      const ry = y + oy, my = py + oy;
      if (ry < 0 || ry >= H || my < 0 || my >= H) continue;
      for (let ox = -half; ox <= half; ox += 2) {
        const rx = x + ox, mx = px + ox;
        if (rx < 0 || rx >= W || mx < 0 || mx >= W) continue;
        const d = ref[ry * W + rx] - mov[my * W + mx];
        err += d * d; n++;
      }
    }
    return n ? err / n : 1e9;
  };
  for (let y = 8; y < H - 8; y += 4) {
    for (let x = 6; x < W - 6; x += 4) {
      let bestE = 1e9, bx = 0, by = 0;
      for (let oy = -search; oy <= search; oy++) {
        for (let ox = -search; ox <= search; ox++) {
          const e = errorAt(prev, curr, x, y, x + ox, y + oy);
          if (e < bestE) { bestE = e; bx = ox; by = oy; }
        }
      }
      if (bestE > 1600) continue;
      let backE = 1e9, rbx = 0, rby = 0;
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const e = errorAt(curr, prev, x + bx, y + by, x + bx + ox, y + by + oy);
          if (e < backE) { backE = e; rbx = ox; rby = oy; }
        }
      }
      if (Math.abs(rbx) + Math.abs(rby) > 1.5) continue;
      if (x <= 0.08 * W || x >= 0.92 * W || y <= 0.06 * H || y >= 0.90 * H) continue;
      xy.push([x, y]); dx.push(bx); dy.push(by);
    }
  }
  if (xy.length < 12) return [0, 0, 0, 0];
  const steady = xy.filter((_, i) => Math.hypot(dx[i], dy[i]) < 1.5).length / xy.length;
  if (steady < 0.15) return [0, 0, steady, xy.length];
  const speed = (/** @type {number} */ sign) => {
    const sel = dy.map((d, i) => [sign * d, dx[i]]).filter(([v, hx]) => v > Math.max(2, 0.65 * Math.abs(hx)));
    if (sel.length < Math.max(5, 0.08 * dy.length)) return 0;
    return median(sel.map(([v]) => v)) / H;
  };
  return [speed(1), speed(-1), steady, xy.length];
}

/** Diagnostic: per-frame central light-region area on the input timeline (10 Hz). @param {string} file */
export function lightAreaSeries(file) {
  const r = spawnSync(ffmpegBin(), ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-threads', '2',
    '-i', file, '-map', '0:v:0', '-an', '-vf', `fps=${FPS},scale=${W}:${H}:flags=area`, '-pix_fmt', 'bgr24', '-f', 'rawvideo', 'pipe:1'],
  { maxBuffer: 512 * 1024 * 1024, timeout: 600_000 });
  if (r.status !== 0 || r.error) return [];
  const bytes = r.stdout ?? Buffer.alloc(0);
  const frames = Math.floor(bytes.length / (W * H * 3));
  /** @type {number[]} */
  const out = [];
  for (let i = 0; i < frames; i++) {
    const frame = new Uint8Array(bytes.buffer, bytes.byteOffset + i * W * H * 3, W * H * 3);
    const { mask } = lightMask(frame);
    out.push(mask.reduce((n, v) => n + v, 0) / mask.length);
  }
  return out;
}

/** @param {Uint8Array} frame */
function lightMask(frame) {
  // ROI matches motion.py: rows 60..192, cols 15..129 of the 144x256 decoded frame.
  const x0 = 15, y0 = 60, rw = 57, rh = 66;
  /** @type {number[]} */
  const low = [], high = [], gray = [];
  for (let y = y0; y < y0 + 132; y++) {
    for (let x = x0; x < x0 + 114; x++) {
      const p = (y * W + x) * 3;
      const r = frame[p], g = frame[p + 1], b = frame[p + 2];
      low.push(Math.min(r, g, b)); high.push(Math.max(r, g, b));
      gray.push(0.114 * b + 0.587 * g + 0.299 * r);
    }
  }
  /** @type {number[]} */
  const mask = new Array(rw * rh).fill(0);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const sy = y0 + Math.floor((y + 0.5) * 132 / rh);
      const sx = x0 + Math.floor((x + 0.5) * 114 / rw);
      const i = (sy - y0) * 114 + (sx - x0);
      if (low[i] >= 165 && high[i] - low[i] < 42) mask[y * rw + x] = 1;
    }
  }
  // 3x3 morphological open (erosion then dilation).
  const erode = new Array(rw * rh).fill(0);
  for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
    let ok = 1;
    for (let oy = -1; oy <= 1 && ok; oy++) for (let ox = -1; ox <= 1; ox++) if (!mask[(y + oy) * rw + x + ox]) { ok = 0; break; }
    erode[y * rw + x] = ok;
  }
  const opened = new Array(rw * rh).fill(0);
  for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
    let hit = 0;
    for (let oy = -1; oy <= 1 && !hit; oy++) for (let ox = -1; ox <= 1; ox++) if (erode[(y + oy) * rw + x + ox]) { hit = 1; break; }
    opened[y * rw + x] = hit;
  }
  return { mask: opened, gray, w: rw, h: rh };
}

/** @param {number[]} mask @param {number} w @param {number} h */
function largestComponent(mask, w, h) {
  const seen = new Uint8Array(mask.length);
  /** @type {number[]} */
  let best = [];
  let bestSize = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    const comp = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const p = /** @type {number} */ (stack.pop());
      comp.push(p);
      const x = p % w, y = Math.floor(p / w);
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (comp.length > bestSize) { best = comp; bestSize = comp.length; }
  }
  return { region: best, size: bestSize };
}

/** @param {number[]} arr @param {number} a @param {number} b */
function medianRange(arr, a, b) {
  return median(arr.slice(Math.max(0, a), Math.min(arr.length, b)));
}
/** @param {number[][]} frames @param {number} p */
function medianPixel(frames, p) {
  if (!frames.length) return 255;
  return median(frames.map((f) => f[p]));
}

/**
 * Read-only picture observations: falling-then-recovering local motion and transient bright patches.
 * Returns candidate review intervals in seconds on the input, never edit decisions.
 * @param {string} file
 */
export function inspectMotion(file) {
  const r = spawnSync(ffmpegBin(), ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-threads', '2',
    '-i', file, '-map', '0:v:0', '-an', '-vf', `fps=${FPS},scale=${W}:${H}:flags=area`, '-pix_fmt', 'bgr24', '-f', 'rawvideo', 'pipe:1'],
  { maxBuffer: 512 * 1024 * 1024, timeout: 600_000 });
  if (r.status !== 0 || r.error) return { ok: false, reason: String(r.error?.message ?? 'picture decode failed') };
  const bytes = r.stdout ?? Buffer.alloc(0);
  const frames = Math.floor(bytes.length / (W * H * 3));
  if (frames < FPS * 2) return { ok: true, movement: [] };
  /** @type {number[][]} */
  const flow = [];
  /** @type {{ mask: number[], gray: number[], w: number, h: number }[]} */
  const light = [];
  let prev = null;
  for (let i = 0; i < frames; i++) {
    const frame = new Uint8Array(bytes.buffer, bytes.byteOffset + i * W * H * 3, W * H * 3);
    const gray = toGray(frame);
    flow.push(prev ? localFlow(prev, gray) : [0, 0, 0, 0]);
    prev = gray;
    light.push(lightMask(frame));
  }
  /** @type {Array<{ start: number, end: number, kind: string, detail: string }>} */
  const chosen = [];
  const add = (/** @type {number} */ a, /** @type {number} */ b, /** @type {string} */ kind, /** @type {string} */ detail) => {
    const s = Math.max(0, a) / FPS, e = Math.min(frames - 1, b) / FPS;
    if (e <= s) return;
    if (chosen.some((x) => x.kind === kind && s < x.end + 1 && e > x.start - 1)) return;
    chosen.push({ start: r3(s), end: r3(e), kind, detail });
  };
  // Falling then recovering local motion in an otherwise stable shot.
  const down = flow.map((f) => f[0]), up = flow.map((f) => f[1]), steady = flow.map((f) => f[2]);
  /** @type {Array<{ score: number, i: number }>} */
  const scores = [];
  for (let i = 0; i <= down.length - FPS; i++) {
    let s = 0;
    for (let k = 0; k < FPS; k++) s += down[i + k];
    if (s >= 0.32) scores.push({ score: s, i });
  }
  scores.sort((a, b) => b.score - a.score);
  for (const { score, i } of scores) {
    const block = down.slice(i, i + FPS);
    const hitIdx = block.map((v, k) => v > 0.02 ? k : -1).filter((k) => k >= 0);
    if (hitIdx.length < 5 || Math.max(...block) < 0.06) continue;
    const last = i + (hitIdx.at(-1) ?? 0);
    const stop = Math.min(up.length, last + 3 * FPS);
    if (stop < last + FPS + 3) continue;
    let best = 0, j = last + 3;
    for (let k = last + 3; k <= stop - FPS; k++) {
      let s = 0;
      for (let m = 0; m < FPS; m++) s += up[k + m];
      if (s > best) { best = s; j = k; }
    }
    if (best < 0.12) continue;
    let rises = 0;
    for (let k = j; k < Math.min(up.length, j + FPS); k++) if (up[k] > 0.025) rises++;
    if (rises < 2) continue;
    let pause = 0;
    for (let k = last + 1; k <= j && k < steady.length; k++) {
      if (steady[k] > 0.48 && down[k] + up[k] < 0.025) pause++;
    }
    if (pause < 3) continue;
    add(i - FPS, j + 2 * FPS, 'motion',
      `局部特征点 1 秒内累计下移约 ${Math.round(score * 100)}% 画高，中间约 ${r3(pause / FPS)} 秒低运动，随后累计上移约 ${Math.round(best * 100)}%。回看有无滑落、弯腰捡取或主动试背，保留有效动作。`);
    break;
  }
  // Transient cohesive light patch relative to both temporal baselines.
  const area = light.map((f) => f.mask.reduce((n, v) => n + v, 0) / f.mask.length);
  /** @type {Array<{ i: number, frac: number }>} */
  const candidates = [];
  for (let i = FPS; i < frames - FPS; i++) {
    if (area[i] <= 0.15) continue;
    const L = light[i], pre = [], post = [];
    for (let k = Math.max(0, i - 2 * FPS); k < i - 6; k++) pre.push(light[k].gray);
    for (let k = i + 6; k < Math.min(frames, i + 2 * FPS); k++) post.push(light[k].gray);
    if (!pre.length || !post.length) continue;
    /** @type {number[]} */
    const dark = [];
    for (let p = 0; p < L.mask.length; p++) {
      if (L.mask[p] && medianPixel(pre, p) < 110 && medianPixel(post, p) < 110) dark.push(p);
    }
    if (dark.length / L.mask.length < 0.09) continue;
    const { region, size } = largestComponent(L.mask, L.w, L.h);
    if (size / L.mask.length < 0.11) continue;
    const regionSet = new Set(region);
    const overlap = dark.filter((p) => regionSet.has(p)).length;
    if (overlap / L.mask.length < 0.055) continue;
    const before = medianRange(area, Math.max(0, i - 2 * FPS), i - 6);
    const after = medianRange(area, i + 6, Math.min(frames, i + 2 * FPS));
    if (area[i] - Math.max(before, after) < 0.13) continue;
    const reg = new Set(region);
    let shift = 0;
    for (let k = i - 2; k <= i + 2 && k < frames; k++) {
      let diff = 0;
      for (let p = 0; p < L.mask.length; p++) if (reg.has(p) && light[k].mask[p] !== L.mask[p]) diff++;
      shift = Math.max(shift, diff / L.mask.length);
    }
    if (shift < 0.07) continue;
    candidates.push({ i, frac: dark.length / L.mask.length });
  }
  for (const { i, frac } of candidates) {
    const neighbors = candidates.filter((x) => Math.abs(x.i - i) <= 2 * FPS);
    const recurring = neighbors.some((p) => Math.abs(p.i - i) >= 5 && Math.min(...area.slice(Math.min(p.i, i), Math.max(p.i, i))) < 0.10);
    if (!recurring && (frac < 0.16 || area[i] < 0.27)) continue;
    if (frac < Math.max(...neighbors.map((x) => x.frac))) continue;
    add(Math.min(...neighbors.map((x) => x.i)) - 5, Math.max(...neighbors.map((x) => x.i)) + 7, 'object',
      `中央浅色区域占比短时升至 ${Math.round(area[i] * 100)}%，其中占观察区域 ${Math.round(frac * 100)}% 的位置前后均偏暗，`
      + (recurring ? '出现多次伸出和回落。' : '轮廓快速改变。')
      + '请区分取填充物、杂物和随包配件。浅色区域变化不能单独判断物品身份。');
  }
  return { ok: true, movement: chosen.sort((a, b) => a.start - b.start) };
}

/** @param {string} text */
export function normText(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{M}\p{N}']/gu, '');
}
/** @param {string} text */
export function wordTokens(text) {
  return String(text ?? '').match(/[\p{L}\p{M}\p{N}'’$€£¥]+(?:[,.]\d+)*[!?.,。？！，、…]*/gu) || [];
}

/** @param {string} raw @param {number} duration */
export function parseSrtWords(raw, duration) {
  // Cue boundaries are all we know. Never invent word times inside a caption.
  /** @type {Array<[number, number, string, null]>} */
  const out = [];
  for (const cue of parseCaptionCues(raw)) {
    for (const token of wordTokens(cue.text)) out.push([cue.start, cue.end, token, null]);
  }
  return { words: validateWords(out, duration, true), precision: 'cue' };
}

/** @param {any} json @param {number} duration */
export function parseWordTranscript(json, duration) {
  if (!isRec(json)) throw new Error('转写不是有效 JSON 对象');
  if (json.duration && Math.abs(Number(json.duration) - duration) > 0.5) throw new Error('转写与媒体时长不符');
  const list = Array.isArray(json.words) ? json.words
    : (Array.isArray(json.segments) ? json.segments.flatMap((/** @type {any} */ s) => Array.isArray(s?.words) ? s.words : []) : []);
  /** @type {Array<[number, number, string, any]>} */
  const words = [];
  for (const w of list) {
    const a = Number(Array.isArray(w) ? w[0] : w?.start);
    const b = Number(Array.isArray(w) ? w[1] : w?.end);
    const t = String(Array.isArray(w) ? w[2] : (w?.text ?? w?.word ?? '')).trim();
    if (!t || !Number.isFinite(a) || !Number.isFinite(b)) throw new Error('存在缺时间或缺文字的词');
    words.push([a, b, t, w]);
  }
  if (!words.length) throw new Error('缺少带时间的 words，无法绑定');
  return { words: validateWords(words, duration, false), precision: 'word' };
}

/** @param {Array<[number, number, string, any]>} words @param {number} duration @param {boolean} cues */
export function validateWords(words, duration, cues = false) {
  for (let i = 0; i < words.length; i++) {
    const [a, b] = words[i];
    if (!(Number.isFinite(a) && Number.isFinite(b) && 0 <= a && a <= b && b <= duration + 0.12 && (!i || a >= words[i - 1][0] - 0.02))) {
      throw new Error('转写时间越界或逆序，不能套用');
    }
    if (!cues && i && a < words[i - 1][1] - 0.031) throw new Error('相邻词时间重叠，请复查');
  }
  return words;
}

const NUM = /\b(?:\d[\d,]*(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty)(?:\s+(?:thousand|hundred|million))?\s*(?:pieces?|dollars?|yen|euros?|pounds?|cm|inches|items?|个|件|円|枚|元|ドル)/i;
const CONTROL = /^(?:(?:好[了的]?|准备|好啦|ready|よーい|3[,、 ]*2[,、 ]*1)[，,、\s]*)?(?:开始|開始|开拍|重来|重新来|再来一遍|よーい|スタート|action|rolling|take (?:two|\d+)|acción|촬영 시작)\s*[。.!！,，、]?$/i;
const PACKING = /填充(?:纸|物|棉)|塞包纸|拿(?:掉|出)杂物|取出杂物|詰め物|緩衝材|(?:remove|take out|pull out|take off) (?:all )?(?:the |this )?(?:stuffing|tissue paper|packing paper|filler)|(?:stuffing|packing paper) (?:out|inside)|papel de relleno|충전재/iu;
const CORRECTION = /我?说错了|我?讲错了|重新说|再说一遍|重来一遍|言い直し|訂正します|あ[、, ]*違う|let me (?:start over|correct that)|i meant to say|me equivoqué|다시 말할게/iu;
const ACCESSORY = /\b(?:pouch|organizer|dust\s?bag|strap|compartments?|inserts?|interior|inside|authenticity card|coin purse|accessories|wallet)\b|付属|内側|ポーチ|ショルダー|中身|ストラップ|内袋|小袋|内衬|肩带|防尘袋|配件|内里|试背|上身效果/i;
const END = /\b(?:come to|join|see you|live\s?stream|don.t miss|link below|tap the|follow me|which one|would you)\b|ライブ|お待ち|どっち|直播|喜欢哪|关注/i;
const QUAL = /\bin my opinion\b|\bpersonally\b|\bi (?:think|feel|prefer)\b|私[はの]|个人认为|我觉得/i;
const CLAIM = /\b(?:waterproof|guaranteed|only\s+\d+|scratch[- ]resistant|first\s+(?:ever|bag|branch)|never\s+(?:made|again))\b|完全防水|世界限定|绝版|全球限量|防刮/i;
const REPAIR = new Set(['sorry', 'ごめん', 'すみません', '重来', '说错了', '不对', '抱歉', '言い直し']);
const NEAR = new Map([['white', 'right'], ['right', 'white'], ['price', 'prize'], ['prize', 'price'],
  ['leather', 'letter'], ['letter', 'leather'], ['candle', 'handle'], ['handle', 'candle']]);
/** @type {Record<string, string>} */
const KIND = {
  slate: '开拍口令待听', burst: '孤立首声', number: '数字改口', restart: '改口重说', repeat: '重复起句',
  near: '近音改口', motion: '突然下坠后回升', object: '浅色物短时出现', detail: '保留配件与结构说明',
  gap: '低声段核对动作', opening: '保护第一句', question: '保住提问', closing: '保住收尾',
  opinion: '保住主观限定', silence: '转写间隔待看', claim: '商品说法待查',
  contrast: '保住并列选项', emphasis: '保住强调语气',
};
const PROTECT = new Set(['closing', 'opening', 'question', 'detail', 'opinion', 'contrast', 'emphasis']);

/**
 * Evidence-only decision rules ported from advisor.py decide(). Never emits cut commands.
 * @param {{ sound?: any, movement?: any[], meta: { duration: number } }} m
 * @param {Array<[number, number, string, any]>} words
 * @param {'word' | 'cue'} [precision]
 */
export function deriveReviewSuggestions(m, words, precision = 'word') {
  const sound = m.sound ?? {};
  const dur = m.meta.duration;
  const n = words.length;
  const w = words.map((x) => normText(x[2]));
  /** @type {any[]} */
  const result = [];
  const add = (/** @type {string} */ k, /** @type {number} */ a, /** @type {number} */ b, /** @type {string} */ detail,
    /** @type {string} */ source = 'transcript', /** @type {string} */ quote = '') => {
    a = Math.max(0, a); b = Math.min(dur, b);
    if (r3(b) <= r3(a)) return;
    const startMs = Math.round(a * 1000), endMs = Math.round(b * 1000);
    const evidenceLevel = source === 'picture' ? 'visual-signal' : source === 'sound' ? 'audio-signal'
      : source === 'sound+transcript' ? 'audio+text' : precision;
    result.push({
      start: r3(a), end: r3(b), startMs, endMs, evidenceLevel, kind: k, label: KIND[k] || k,
      state: PROTECT.has(k) ? 'protect' : 'review', detail, signal: source, quote, allowAutoCut: false,
    });
  };
  const phrase = (/** @type {number} */ i, /** @type {number} */ j) => words.slice(Math.max(0, i), Math.min(n, j + 1)).map((x) => x[2]).join(' ');
  const span = (/** @type {string} */ kind, /** @type {number} */ i, /** @type {number} */ j, /** @type {string} */ msg) => {
    i = Math.max(0, i); j = Math.min(n - 1, j);
    if (j < i) return;
    const start = words[i][0], end = words[j][1];
    if (['detail', 'contrast', 'opinion', 'claim'].includes(kind)
      && result.some((k) => k.kind === kind && k.end >= end - 0.9 && k.start <= start)) return;
    add(kind, start, Math.max(start + 0.08, end), msg, 'transcript', phrase(i, j));
  };
  for (const r of (m.movement ?? [])) add(r.kind, r.start, r.end, r.detail, 'picture');
  for (const r of (sound.early ?? [])) {
    if (r.start < 0.7 && r.next - r.end >= 0.3) {
      add('burst', r.start, r.end, `在 ${r.next.toFixed(2)} 秒再次起声。听清是否场外口令，下一句保留。`, 'sound');
    }
  }
  let offset = 0;
  if (n) {
    for (let j = 0; j < Math.min(n, 4); j++) {
      if (words[0][0] > 2 || words[j][1] - words[0][0] > 1.8) break;
      if (CONTROL.test(phrase(0, j)) && (precision !== 'cue' || j + 1 === n || words[j + 1][0] >= words[j][1]) && (j + 1 === n || words[j + 1][0] - words[j][1] > 0.22 || /[.!。！]$/.test(words[j][2]))) {
        span('slate', 0, j, '分辨场外人和主播，核对首个有效音节。');
        offset = j + 1;
        break;
      }
    }
    if (offset < n) {
      let j = offset;
      while (j + 1 < n && words[j + 1][1] - words[offset][0] < 8 && !/[!?.？！。]$/.test(words[j][2]) && words[j + 1][0] - words[j][1] < 1.3) j++;
      span('opening', offset, j, '开头按完整语义取舍。有效提问应连同画面保留，若与重说重合先听上下句。');
    }
  }
  for (let i = 0; i < n; i++) {
    const [a, b, t] = words[i];
    if (i && a - words[i - 1][1] >= 1.35) {
      const u = words[i - 1][1];
      const quiet = (sound.quiet ?? []).map((/** @type {number[]} */ [x, y]) => [Math.max(u, x), Math.min(a, y)])
        .filter((/** @type {number[]} */ [x, y]) => y - x > 0.65);
      if (quiet.length) {
        for (const [x, y] of quiet) add('gap', x, y, '低声与转写间隔重合。查看是否展示内里、试背或换款，保留有效动作和下一句首音。', 'sound+transcript', phrase(i - 1, i));
      } else add('silence', u, a, '只有转写间隔，不能据此判定静音。核对轻声词和试背动作。', 'transcript', phrase(i - 1, i));
    }
    if (t.includes('?') || t.includes('？')) {
      let j = i;
      while (j > offset && !/[!?.？！。]$/.test(words[j - 1][2]) && a - words[j - 1][0] < 6) j--;
      if (i > j || !['right', 'okay', 'yes'].includes(w[i])) span('question', j, i, '核对问题、比较对象及回答是否完整，提问时保留主播画面。');
    }
    if (i >= offset && QUAL.test(phrase(i - 3, i)) && !QUAL.test(phrase(i - 3, i - 1))) span('opinion', i - 2, i + 7, '个人偏好不能剪成客观结论。');
    if (ACCESSORY.test(t)) span('detail', i - (precision === 'cue' ? 0 : 3), i + (precision === 'cue' ? 0 : 3),
      '有配件或内部结构讲解。确认手中实物与口播相符后保留。');
    if (/(?:[あぁア][、, ]*違う|说错了|言い直し|すみません、訂正)/.test(phrase(i - 1, i).replace(/ /g, ''))
      && !/違う|说错了|言い直し|訂正/.test(phrase(i - 1, i - 1))) {
      span('restart', i >= 1 && ['あ', 'ア'].includes(w[i - 1]) ? i - 1 : i, i + 1, '疑似自我纠正，请听前后数量并对照手势。');
    }
    if (i && i + 1 < n && (['her', 'his'].includes(w[i]) && ['her', 'his'].includes(w[i + 1]) && w[i] !== w[i + 1]
      || ['she', 'he'].includes(w[i]) && ['she', 'he'].includes(w[i + 1]) && w[i] !== w[i + 1])) {
      span('restart', i - 1, i + 2, '相邻代词可能改口，结合上下句核实所指。');
    }
    if (i + 5 < n && w[i + 1] === w[i + 4] && w[i + 2] === w[i + 5] && w[i] !== w[i + 3]
      && ['she', 'he', 'you', 'we', 'i', 'they'].includes(w[i]) && ['she', 'he', 'you', 'we', 'i', 'they'].includes(w[i + 3])
      && words[i + 5][1] - a < 4) span('restart', i, i + 5, '同一句式变更主语，保住正确指代，确认是否为刻意对照。');
    if (i && w[i] === 'never' && i + 1 < n && /[,，…]|\.\.\.$/.test(t) && ["it's", 'it', 'this', 'i'].includes(w[i + 1])) {
      span('restart', i - 1, i + 2, '否定词后换句，核实是否放弃半句。不能自动删否定。');
    }
    if (i > 0 && ['uh', 'um', 'erm', 'えーと', '那个'].includes(w[i]) && b - a >= 0.3) span('restart', i - 1, i + 1, '检查是否为可压缩的犹豫声。');
    if (i + 3 < n && NEAR.get(w[i]) === w[i + 2] && w[i + 1] && w[i + 3] === w[i + 1] && words[i + 3][1] - a < 3.5) {
      span('near', i, i + 3, '相近发音接同一词。回听判断是改口还是在比较两个选项。');
    }
    if (i >= 1 && i + 2 < n && ['the', 'a', 'an'].includes(w[i - 1]) && NEAR.get(w[i]) === w[i + 2]
      && w[i + 1] === w[i - 1] && words[i + 2][1] - a < 3.5) {
      span('near', i - 1, i + 2, '相同冠词后紧接近音词，按当前商品部位和原声核词。');
    }
    if (i > 1 && i + 2 < n && w[i] === 'not') {
      const prevPair = words.slice(Math.max(0, i - 5), i - 1).map((x) => x[2]);
      const nextPair = w.slice(i + 1, i + 3);
      for (let k = 0; k + 1 < prevPair.length; k++) {
        if (prevPair[k] === nextPair[0] && prevPair[k + 1] === nextPair[1]) {
          span('restart', i - 4, i + 6, '短语被直接否定，检查后面的重新解释。保留更正后的动作和含义。');
          break;
        }
      }
    }
    if ((t.endsWith('...') || t.endsWith('…')) && i + 1 < n && w.slice(Math.max(0, i - 4), i).includes(w[i + 1])
      || (w[i] === 'oh' && i > 1 && ['most', 'the', 'is', 'this'].includes(w[i - 1]))) {
      span('restart', i - 3, i + 5, '半句停住后重新起句，核听前后原声，避免切掉后面的主语。');
    }
    if (CLAIM.test(phrase(i - 2, i)) && !CLAIM.test(phrase(i - 2, i - 1))) {
      span('claim', i - 2, i + 3, '数量、历史或性能属于需要依据的说法。转写只用于定位，不能代替证明。');
    }
    if (REPAIR.has(w[i]) || (w[i] === 'no' && i >= 2 && i + 1 < n && w.slice(Math.max(0, i - 5), i).includes(w[i + 1])
      && w.slice(i - 3, i).some((x) => x.length > 2 && w.slice(i + 1, i + 7).includes(x)))) {
      const left = Math.max(0, i - 13), right = Math.min(n - 1, i + 12);
      let l = left, rr = right;
      while (l < i && a - words[l][0] > 5) l++;
      while (rr > i && words[rr][1] - a > 5) rr--;
      const pre = phrase(l, i - 1).match(NUM) || [], post = phrase(i + 1, rr).match(NUM) || [];
      if (pre.length && post.length && pre.at(-1)?.toLowerCase() !== post[0]?.toLowerCase()) {
        span('number', l, rr, `${pre.at(-1)} → ${post[0]}。回听纠正句，另核商品资料，未核实的数量不作卖点。`);
      } else {
        span('restart', Math.max(l, i - 4), Math.min(rr, i + 5), '疑似改口或否定后重述。听完整两句，保留限定、准确的重说和自然呼吸。');
      }
    }
  }
  // Restrict phrase evidence to one continuous utterance. A CJK cue can be a single token.
  for (let i = 0; i < n; i++) {
    let j = i;
    while (j > 0 && i - j < 6 && words[i][1] - words[j - 1][0] <= 5 && words[j][0] - words[j - 1][1] < 0.9) j--;
    for (const rule of [PACKING, CORRECTION]) {
      if (!rule.test(phrase(j, i)) || rule.test(phrase(j, i - 1))) continue;
      let k = i;
      while (k > j && !rule.test(phrase(k, i))) k--;
      const kind = rule === PACKING ? 'object' : 'restart';
      const prior = result.find(x => x.kind === kind && x.start < words[i][1] && x.end > words[k][0]);
      if (!prior) {
        span(kind, k, i, kind === 'object' ? '提到填充物或清理动作。先看是否在说明容量、包装或配件，不能仅凭口播判定取物。' : '明确的重说或更正线索，先核听上下句，保留更正后的内容。');
      } else if (kind === 'object' && prior.signal === 'picture') {
        prior.signal = 'picture+transcript'; prior.evidenceLevel = 'visual+text'; prior.quote = phrase(k, i);
      }
    }
    if (i && w[i].length >= 5 && /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(w[i]) && w[i] === w[i - 1]
      && words[i][0] >= words[i - 1][1] && words[i][0] - words[i - 1][1] < 1.8) {
      span('repeat', i - 1, i, '相邻的整句重复，核实是重说、字幕重复还是刻意强调。');
    }
  }
  for (let i = 3; i < n - 2; i++) {
    if (!w[i] || !w[i + 1] || !w[i + 2]) continue;
    for (let j = Math.max(0, i - 14); j < i - 2; j++) {
      if (words[i][0] - words[j][0] > 6.5 || w[i] !== w[j] || w[i + 1] !== w[j + 1] || w[i + 2] !== w[j + 2]) continue;
      if (j && w[j - 1] === 'if' && i === j + 3) { span('emphasis', j - 1, i + 2, '条件句紧接同一句，先按修辞性强调保留。'); break; }
      if (i + 3 < n && j + 3 < i && !w.slice(j, i).some((x) => REPAIR.has(x))) {
        const skip = new Set(['our', 'the', 'my', 'a', 'this', 'with', 'is']);
        const a1 = w.slice(j + 3, i).find((x) => !skip.has(x));
        const a2 = w.slice(i + 3, i + 7).find((x) => !skip.has(x));
        if (a1 && a2 && a1 !== a2) { span('contrast', j, i + 5, '相似句式后接了不同内容。先保留并列款式，核对有无真实重复。'); break; }
      }
      if (result.some((c) => ['number', 'repeat', 'near', 'restart', 'detail'].includes(c.kind)
        && c.end >= words[j][0] && c.start < words[i + 2][1])) continue;
      span('repeat', j, i + 2, '相同起句再次出现，若后半句有对比信息或刻意强调则保留。');
      break;
    }
  }
  if (n) {
    const k = w.findIndex((x, i) => i >= Math.max(0, n - 22)
      && words[n - 1][1] - words[i][0] < 8 && END.test(phrase(i, i + 1)));
    if (k >= 0) span('closing', k, n - 1, '保留结尾提问或直播邀请，核实尾音完整。');
  }
  for (const [a, b] of (sound.quiet ?? [])) {
    if (b - a >= 1.6 && !result.some((x) => ['gap', 'silence'].includes(x.kind) && x.start < b && x.end > a)) {
      add('gap', a, b, '低声段可能有有效动作、轻声词或环境声，先看前后镜头。', 'sound');
    }
  }
  for (const x of result) {
    x.overlap = [...new Set(result.filter((y) => y.state === 'protect' && x.state === 'review'
      && y.end > x.start && y.start < x.end).map((y) => y.kind))].sort();
  }
  return result.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Read-only caption layout suggestions, preserving every non-whitespace character and punctuation. */
const CUE_NAME = /\b(?:Yves Saint Laurent|Louis Vuitton|Christian Dior|Lady Dior|Christmas Bag Offers|LOEWE|Celine|Chanel|Hermès)\b/i;
const CUE_COST = /\b(?:(?:roughly )?around|about|under|over|approximately|less than|more than) (?:[$¥€£] *)?\d[\d,.]*(?: dollars?)?/i;
const CUE_JA = /(?:です|ます|でした|ですね|ですよ|ますね|ますよ|でしたね|ました)[。！]?/;
const CUE_STOP = /[.!?。！？…]["”’」]*$/;
const CUE_TIGHT = /\b(?:a|an|the|this|my|your|of|to|and|for|around|really|very|best|at|in|on|is|are|tiny|little)$/i;
const plain = (/** @type {string} */ s) => String(s ?? '').split(/\s+/).filter(Boolean).join(' ');
const charWidth = (/** @type {string} */ s) => [...String(s ?? '')].reduce((n, c) => n + ((c.codePointAt(0) ?? 0) > 0x2e80 ? 2 : 1), 0);
const cross = (/** @type {string} */ text, /** @type {number} */ cut) => {
  /** @type {Array<[RegExp, string]>} */
  const keys = [[CUE_NAME, '品牌或款名'], [CUE_COST, '金额和限定词']];
  for (const [re, label] of keys) {
    for (const m of text.matchAll(new RegExp(re.source, 'gi'))) {
      if (m.index < cut && m.index + m[0].length > cut) return `${label}“${m[0]}”`;
    }
  }
  return '';
};
const wrap = (/** @type {string} */ text) => {
  if (charWidth(text) <= 30) return text;
  /** @type {Array<{ cost: number, text: string }>} */
  const options = [];
  for (const m of text.matchAll(/ /g)) {
    const cut = m.index;
    const a = text.slice(0, cut), b = text.slice(cut + 1);
    const x = charWidth(a), y = charWidth(b);
    if (Math.max(x, y) > 42 || Math.min(x, y) < 5 || cross(text, cut)) continue;
    let cost = Math.abs(x - y) + 3 * Math.max(0, Math.max(x, y) - 34) + 18 * (CUE_TIGHT.test(a) ? 1 : 0);
    if (/\b(?:tiny little bit|a little bit|right here)\b/i.test(text)
      && text.search(new RegExp(`\\b(?:tiny little bit|a little bit|right here)\\b`, 'i')) < cut
      && cut < text.search(new RegExp(`\\b(?:tiny little bit|a little bit|right here)\\b`, 'i'))
        + (text.match(/\b(?:tiny little bit|a little bit|right here)\b/i)?.[0].length ?? 0)) continue;
    cost -= CUE_STOP.test(a) ? 15 : a.endsWith(',') ? 8 : 0;
    options.push({ cost, text: `${a}\n${b}` });
  }
  if (options.length) return options.sort((a, b) => a.cost - b.cost)[0].text;
  return charWidth(text) <= 42 ? text : '';
};
const validCue = (/** @type {any} */ c) => Number.isFinite(Number(c?.start)) && Number.isFinite(Number(c?.end))
  && Number(c.start) >= 0 && Number(c.start) < Number(c.end) && Boolean(plain(c?.text))
  && !/[<>{}]|\n\s*\n/.test(String(c?.text ?? ''));

/** @param {Array<{ start: number, end: number, text: string }>} cues */
export function proposeCueLayout(cues) {
  const list = Array.isArray(cues) ? cues : [];
  /** @type {any[]} */
  const proposals = [];
  /** @param {number} i @returns {[number, string[], string] | null} */
  const pair = (i) => {
    const [left, right] = list.slice(i, i + 2);
    if (!validCue(left) || !validCue(right)) return null;
    const a = plain(left.text), b = plain(right.text);
    const gap = right.start - left.end;
    if (gap < 0 || gap > 0.60 || CUE_STOP.test(a)) return null;
    const duration = right.end - right.start;
    if (CUE_JA.test(b) && duration < 0.45 && /[ぁ-んァ-ヶ一-龥]$/.test(a) && !left.text.includes('\n') && charWidth(a + b) <= 32) {
      return [2, [a + b], `日语句尾“${b}”只显示 ${duration.toFixed(2)} 秒，建议接回前句。两组间隔 ${gap.toFixed(2)} 秒，先回听是否属于同一句。`];
    }
    if (gap > 0.20) return null;
    const joined = `${a} ${b}`;
    let key = cross(joined, a.length);
    if (!key) {
      if (!(duration < 0.85 && /^[a-z]{2,10}[.!?]$/.test(b)
        && /\b(?:around|over|the|best|on|of|in|right|at|from)$/i.test(a))) return null;
      key = `承接前文的短尾词“${b}”只显示 ${duration.toFixed(2)} 秒`;
    } else key += '被拆到相邻两组';
    const split = /^(.+?[.!?]) ([A-Z][^.!?]{1,24})$/.exec(b);
    if (split && i + 2 < list.length) {
      const third = list[i + 2];
      if (validCue(third) && third.start - right.end >= 0 && third.start - right.end <= 0.20 && /^[a-z]/.test(plain(third.text))) {
        const groups = [wrap(`${a} ${split[1]}`), wrap(`${split[2]} ${plain(third.text)}`)];
        if (groups.every(Boolean)) return [3, groups, `${key}，按句末重分为两组，回听确定新切点。`];
      }
    }
    if (charWidth(joined) > 68) {
      const matches = [CUE_NAME, CUE_COST].flatMap((re) => [...joined.matchAll(new RegExp(re.source, 'gi'))])
        .filter((m) => m.index < a.length);
      if (matches.length && matches[0].index) {
        const at = matches[0].index;
        const groups = [wrap(joined.slice(0, at).trimEnd()), wrap(joined.slice(at))];
        if (groups.every(Boolean)) return [2, groups, `${key}，将完整词组移至第二组，切点随首词起声复核。`];
      }
      return null;
    }
    const w = wrap(joined);
    return w ? [2, [w], `${key}，建议合并显示并检查手机端字宽。`] : null;
  };
  let i = 0;
  while (i < list.length) {
    const cue = list[i];
    let candidate = i + 1 < list.length ? pair(i) : null;
    if (!candidate && validCue(cue) && cue.text.includes('\n')) {
      const whole = plain(cue.text);
      const lines = cue.text.split('\n');
      let key = '';
      for (let k = 1; k < lines.length; k++) {
        const cut = plain(lines.slice(0, k).join(' ')).length;
        key = cross(whole, cut);
        if (key) break;
      }
      const w = wrap(whole);
      if (key && w) candidate = [1, [w], `${key}在同组内被换行拆开，仅重排文字，保持时码。`];
    }
    if (!candidate) { i++; continue; }
    const [count, groups, reason] = candidate;
    const span = list.slice(i, i + count);
    const start = cue.start, end = span.at(-1)?.end ?? cue.end;
    const before = span.map((q) => q.text);
    const after = groups.join('\n\n');
    const speed = groups.reduce((n, g) => n + charWidth(plain(g)), 0) / (end - start);
    if (String(before.join('')).replace(/\s+/g, '') !== after.replace(/\s+/g, '')
      || (count > 1 && (end - start > 7 || speed > 27))) { i++; continue; }
    const note = speed > 22 ? `${reason}整体阅读速度偏快，先核相邻留白，勿删词。` : reason;
    proposals.push({
      start, end, before, after, reason: note, groups, widthPerSecond: r3(speed),
      source: '仅依据字幕文本与时间码，未由本规则听核', allowAutoCut: false,
    });
    i += count;
  }
  return proposals;
}

/**
 * Build the version-bound, evidence-only review report shown in the rough-cut and screening entry.
 * @param {string} file @param {{ project?: string, sha256?: string, duration?: number,
 *   transcript?: string, captionPath?: string, motion?: boolean, audio?: boolean }} [opts]
 */
export async function buildReviewReport(file, opts = {}) {
  const probed = probeMedia(file);
  if (!probed.ok) return { ok: false, reason: probed.reason };
  const meta = /** @type {NonNullable<typeof probed.meta>} */ (probed.meta);
  const sha256 = sha256File(file);
  if (opts.sha256 && opts.sha256.toLowerCase() !== sha256) throw new Error('MEDIA_HASH_MISMATCH');
  const audio = meta.audio && opts.audio !== false ? analyzeAudio(file) : { ok: true, duration: meta.duration, early: [], quiet: [] };
  const picture = meta.video && opts.motion !== false ? inspectMotion(file) : { ok: true, movement: [] };
  if (!audio.ok || !picture.ok) return { ok: false, reason: audio.ok ? (/** @type {{ reason?: string }} */ (picture).reason ?? 'motion inspection failed') : (/** @type {{ reason?: string }} */ (audio).reason ?? 'audio analysis failed') };
  const m = { meta, sha256, sound: audio, movement: picture.movement };
  /** @type {Array<[number, number, string, any]>} */
  let words = [];
  let precision = 'none';
  let binding = 'none';
  let transcriptSha256 = null;
  let transcriptPath = null;
  const transcript = opts.transcript;
  if (transcript && typeof transcript === 'string') {
    const raw = await readFile(transcript);
    transcriptSha256 = sha256Data(raw);
    transcriptPath = transcript;
    const text = raw.toString('utf8').replace(/^\uFEFF/, '');
    let parsed;
    if (['.srt', '.vtt'].includes(extname(transcript).toLowerCase())) {
      if (basename(transcript, extname(transcript)).toLowerCase() !== basename(file, extname(file)).toLowerCase()) {
        throw new Error('字幕与媒体同名后方可配对，仍需确认版本与剪辑时间轴');
      }
      parsed = parseSrtWords(text, meta.duration);
      if (!parsed.words.length) throw new Error('EMPTY_TRANSCRIPT');
    } else {
      const json = JSON.parse(text);
      const normPath = (/** @type {string} */ p) => String(p ?? '').replace(/\\/g, '/').toLowerCase();
      if (json.source && normPath(json.source) !== normPath(file)) {
        throw new Error('转写指向另一份媒体');
      }
      if (json.sourceSha256 && json.sourceSha256 !== sha256) {
        throw new Error('媒体版本与转写不一致');
      }
      parsed = parseWordTranscript(json, meta.duration);
      binding = json.sourceSha256 === sha256 ? 'sha256' : 'unverified';
    }
    words = parsed.words;
    precision = parsed.precision;
    if (binding === 'none') binding = 'unverified';
  }
  const items = deriveReviewSuggestions(m, words, precision === 'word' ? 'word' : 'cue');
  let cueLayout = [];
  if (opts.captionPath) {
    const cap = await readFile(opts.captionPath, 'utf8');
    const cues = parseCaptionCues(cap);
    cueLayout = proposeCueLayout(cues);
  }
  return {
    ok: true,
    schema: 'bobbyfilm.review-suggestions/1',
    project: opts.project ?? null,
    media: file, sha256, duration: meta.duration, timeline: 'seconds_on_input',
    precision, transcriptPath, transcriptSha256, transcriptBinding: binding,
    pointWords: words.filter(([a, b]) => a === b).length,
    coverage: { sound: Boolean(meta.audio && opts.audio !== false), picture: Boolean(meta.video && opts.motion !== false), text: Boolean(words.length) },
    limits: [
      ...(!words.length ? ['NO_TRANSCRIPT'] : binding !== 'sha256' ? ['UNVERIFIED_TRANSCRIPT'] : []),
      ...(precision === 'cue' ? ['CUE_TIMES_ONLY'] : []),
      'NO_OBJECT_IDENTIFICATION', 'NO_SPEECH_UNDERSTANDING',
    ],
    allowAutoCut: false,
    items, cueLayout,
    protection: {
      slatePolicy: '有效开场与首句默认保护，不自动删除前两秒',
      actionOverlap: 'review 与 protect 重叠时优先人工确认',
      noAutoEdit: true,
    },
  };
}

/** @param {string} text */
export function parseCaptionCues(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const stamp = (/** @type {string} */ s) => {
    const m = /^(\d{1,2}:)?(\d{1,2}):(\d{2})[,.](\d{1,3})/.exec(s.trim());
    if (!m) return NaN;
    return ((Number(m[1] ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : parseInt(m[2], 10)) * 60 + Number(m[3])) * 1000
      + Number(m[4].padEnd(3, '0').slice(0, 3))) / 1000;
  };
  /** @type {Array<{ start: number, end: number, text: string }>} */
  const out = [];
  for (const block of raw.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->').map(stamp);
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]*>/g, '').trim();
    if (Number.isFinite(a) && Number.isFinite(b) && body) out.push({ start: a, end: b, text: body });
  }
  return out;
}
