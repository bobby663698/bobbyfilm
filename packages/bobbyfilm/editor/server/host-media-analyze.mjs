// @ts-check
/**
 * Real signal measurements for host-video auto picture/sound handling and pre-delivery checks.
 * Every value comes from decoding the actual media with FFmpeg (RGB frames, astats, silencedetect);
 * when a probe fails the real reason is returned and nothing is invented or written to the project.
 * Subjective checks (continuous watching, listening, user approval) stay explicitly unrun.
 */
import { spawnSync } from 'node:child_process';
import { ffmpegBin } from './ffmpeg-bin.mjs';
import { detectSpeech } from './voice-detect.mjs';

const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/** @param {string} file @param {string[]} args @param {boolean} [binary] */
function runFfmpeg(file, args, binary = false) {
  const bin = ffmpegBin();
  const run = spawnSync(bin, ['-hide_banner', '-nostats', '-i', file, ...args], {
    encoding: binary ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 180000, windowsHide: true,
  });
  if (run.error) return { ok: false, reason: String(run.error.message || run.error) };
  if (run.status !== 0) {
    const err = String(run.stderr ?? '').trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}`;
    return { ok: false, reason: err };
  }
  return { ok: true, out: binary ? (run.stdout ?? Buffer.alloc(0)) : `${run.stdout ?? ''}\n${run.stderr ?? ''}`, stderr: String(run.stderr ?? '') };
}

/** Real container duration in seconds from ffmpeg's own Duration line. @param {string} file */
export function probeDuration(file) {
  const run = spawnSync(ffmpegBin(), ['-hide_banner', '-i', file, '-f', 'null', '-'], { encoding: 'utf8', timeout: 180000, windowsHide: true });
  const text = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  const m = /Duration:\s*(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)/.exec(text);
  if (!m) return NaN;
  return (+m[1] * 3600 + +m[2] * 60 + +m[3]);
}

/** 8x8 luminance fingerprint, one bit per block relative to the frame mean. @param {Buffer} bytes @param {number} off */
function fingerprint(bytes, off) {
  const grid = Array(64).fill(0), cnt = Array(64).fill(0);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const p = off + (y * 64 + x) * 3;
      const yv = 0.2126 * bytes[p] + 0.7152 * bytes[p + 1] + 0.0722 * bytes[p + 2];
      const i = Math.floor(y / 8) * 8 + Math.floor(x / 8);
      grid[i] += yv; cnt[i]++;
    }
  }
  const mean = grid.reduce((a, b) => a + b, 0) / 64;
  return grid.map((v, i) => (v / cnt[i] >= mean ? 1 : 0)).join('');
}

/** Hamming distance between two 64-bit fingerprints. */
export function fingerprintDistance(a, b) {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) d++;
  return d;
}

/**
 * Decode real RGB frames (2 fps, 64x64) and measure overexposure, underexposure, washed-out colour,
 * red/yellow cast, abrupt cuts and repeated shots. Returns timecoded program findings, never edits the file.
 * @param {string} file @param {{ fps?: number, overexposed?: number, underexposed?: number, duplicateBits?: number, cutBits?: number }} [opts]
 */
export function measurePicture(file, opts = {}) {
  const fps = num(opts.fps) > 0 ? Math.min(10, num(opts.fps)) : 2;
  const run = runFfmpeg(file, ['-vf', `fps=${fps},scale=64:64,format=rgb24`, '-f', 'rawvideo', '-'], true);
  if (!run.ok) return { ok: false, reason: run.reason };
  const bytes = /** @type {Buffer} */ (run.out);
  const size = 64 * 64 * 3;
  const count = Math.floor(bytes.length / size);
  if (!count) return { ok: false, reason: 'no decodable frames' };
  /** @type {any[]} */
  const frames = [];
  /** @type {string[]} */
  const prints = [];
  for (let i = 0; i < count; i++) {
    const off = i * size;
    let r = 0, g = 0, b = 0, high = 0, low = 0, cr = 0, cg = 0, cb = 0, cn = 0;
    let sat = 0, lumaSq = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const p = off + (y * 64 + x) * 3;
        const R = bytes[p], G = bytes[p + 1], B = bytes[p + 2];
        const yv = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        r += R; g += G; b += B; sat += (Math.max(R, G, B) - Math.min(R, G, B)) / 255; lumaSq += yv * yv;
        if (yv > 240) high++;
        if (yv < 35) low++;
        if (x >= 16 && x < 48 && y >= 8 && y < 48) { cr += R; cg += G; cb += B; cn++; }
      }
    }
    const n = 64 * 64;
    const meanLuma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / n;
    frames.push({
      t: r3(i / fps), luma: r3(meanLuma / 255), sat: r3(sat / n),
      contrast: r3(Math.sqrt(Math.max(0, lumaSq / n - meanLuma * meanLuma)) / 255),
      overexposed: r3(high / n), underexposed: r3(low / n),
      center: { r: r3(cr / cn), g: r3(cg / cn), b: r3(cb / cn) },
    });
    prints.push(fingerprint(bytes, off));
  }
  const meanOf = (/** @type {string} */ k) => r3(frames.reduce((a, f) => a + num(f[k]), 0) / count);
  const avg = {
    luma: meanOf('luma'), sat: meanOf('sat'), contrast: meanOf('contrast'),
    overexposed: meanOf('overexposed'), underexposed: meanOf('underexposed'),
    centerR: r3(frames.reduce((a, f) => a + f.center.r, 0) / count),
    centerG: r3(frames.reduce((a, f) => a + f.center.g, 0) / count),
    centerB: r3(frames.reduce((a, f) => a + f.center.b, 0) / count),
  };
  const overLimit = num(opts.overexposed) > 0 ? num(opts.overexposed) : 0.25;
  const underLimit = num(opts.underexposed) > 0 ? num(opts.underexposed) : 0.25;
  const dupBits = num(opts.duplicateBits) > 0 ? num(opts.duplicateBits) : 6;
  const cutBits = num(opts.cutBits) > 0 ? num(opts.cutBits) : 30;
  /** @type {any[]} */
  const issues = [];
  const overFrames = frames.filter((f) => f.luma > 0.82 || f.overexposed > overLimit);
  const underFrames = frames.filter((f) => f.luma < 0.24 || f.underexposed > underLimit);
  const washed = frames.filter((f) => f.sat < 0.12 && f.contrast < 0.12);
  const cast = frames.filter((f) => (f.center.r - f.center.g > 22 || f.center.r - f.center.b > 42) && f.sat > 0.18);
  if (overFrames.length) issues.push({ kind: 'overexposed', atSec: overFrames[0].t, value: overFrames[0].luma, note: '真实帧亮度/过曝像素超标，建议降曝光后再与原片比较' });
  if (underFrames.length) issues.push({ kind: 'underexposed', atSec: underFrames[0].t, value: underFrames[0].luma, note: '真实帧偏暗，建议提亮并检查暗部细节' });
  if (washed.length) issues.push({ kind: 'washed_out', atSec: washed[0].t, value: washed[0].sat, note: '真实帧饱和度与对比度偏低，画面偏灰' });
  if (cast.length) issues.push({ kind: 'red_yellow_cast', atSec: cast[0].t, value: r3(cast[0].center.r - cast[0].center.b), note: '中心区域偏红偏黄，需核对肤色与商品本色' });
  for (let i = 1; i < prints.length; i++) {
    const d = fingerprintDistance(prints[i - 1], prints[i]);
    if (d > cutBits) issues.push({ kind: 'abrupt_cut', atSec: frames[i].t, endSec: frames[i].t + r3(1 / fps), value: d, note: '相邻采样帧构图突变，回看剪口是否突兀' });
  }
  /* Repeated shots are matched as a short fingerprint SEQUENCE with a real cut boundary on at least one side:
     a single static frame shared by a long still shot is not a repeated insert. */
  const win = 2;
  for (let i = 0; i + win <= prints.length; i++) {
    let matched = false;
    for (let j = i + win + 1; j + win <= prints.length; j++) {
      if (frames[j].t - frames[i].t < 2) continue;
      const d0 = fingerprintDistance(prints[i], prints[j]);
      const d1 = fingerprintDistance(prints[i + 1], prints[j + 1]);
      if (d0 > dupBits || d1 > dupBits) continue;
      const leftEdge = j > 0 ? fingerprintDistance(prints[j - 1], prints[j]) : 0;
      const rightEdge = i + win < prints.length ? fingerprintDistance(prints[i + win - 1], prints[i + win]) : 0;
      if (leftEdge <= dupBits && rightEdge <= dupBits) continue;
      issues.push({ kind: 'duplicate_shot', atSec: frames[i].t, endSec: r3(frames[j + win - 1].t),
        value: Math.max(d0, d1), note: '两段带剪切边界的采样序列构图高度一致，疑似重复插入镜头' });
      i = j + win - 1;
      matched = true;
      break;
    }
    if (matched && issues.filter((x) => x.kind === 'duplicate_shot').length >= 8) break;
  }
  return {
    ok: true, file, duration: r3(count / fps), frames: count, fps, mean: avg,
    issues, checksRun: ['program', 'frame-sample'],
  };
}

/** Parse the first channel's summary value from FFmpeg `astats` output (which prefixes lines with `[Parsed_astats_...]`). @param {string} text @param {string} key */
function parseAstats(text, key) {
  const val = '(-?[\\d.]+(?:e[+-]?\\d+)?|N/A|-inf|inf)';
  const m = new RegExp(`\\]\\s*${key}:\\s*${val}`, 'im').exec(text)
    || new RegExp(`^\\s*${key}:\\s*${val}`, 'im').exec(text);
  if (!m || m[1] === 'N/A' || m[1] === 'inf') return NaN;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : -Infinity;
}

/** Parse unclosed trailing silence from `silencedetect` so a silent tail is located by its real start. */
function rawSilences(text, duration) {
  /** @type {Array<{ from: number, to: number }>} */
  const out = [];
  let from = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const a = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (a) { from = Number(a[1]); continue; }
    const b = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (b && from !== null) { out.push({ from: r3(from), to: r3(Number(b[1])) }); from = null; }
  }
  if (from !== null && Number.isFinite(duration)) out.push({ from: r3(from), to: r3(duration) });
  return out;
}

/**
 * Measure real audio: RMS, peak, noise floor, high-frequency energy, real speech/silence spans,
 * silent tail and conservative noise / harshness / far-mic flags. Never claims a rendered result.
 * @param {string} file @param {{ tailSec?: number }} [opts]
 */
export function measureAudio(file, opts = {}) {
  const full = runFfmpeg(file, ['-af', 'astats=metadata=1:reset=0', '-f', 'null', '-']);
  if (!full.ok) return { ok: false, reason: full.reason };
  const high = runFfmpeg(file, ['-af', 'highpass=f=5000,astats=metadata=1:reset=0', '-f', 'null', '-']);
  if (!high.ok) return { ok: false, reason: high.reason };
  const duration = probeDuration(file);
  const speech = detectSpeech(file, { noise: '-35dB', minDuration: 0.2, duration: Number.isFinite(duration) ? duration : undefined });
  if (!speech.ok) return { ok: false, reason: speech.reason };
  const sd = runFfmpeg(file, ['-af', 'silencedetect=noise=-35dB:d=0.2', '-f', 'null', '-']);
  if (!sd.ok) return { ok: false, reason: sd.reason };
  const text = String(full.out), highText = String(high.out);
  const rmsDb = parseAstats(text, 'RMS level dB');
  const peakDb = parseAstats(text, 'Peak level dB');
  const noiseFloorDb = parseAstats(text, 'Noise floor dB');
  const highFreqDb = parseAstats(highText, 'RMS level dB');
  const highRatio = Number.isFinite(rmsDb) && Number.isFinite(highFreqDb) ? r3(highFreqDb - rmsDb) : NaN;
  const tailSec = num(opts.tailSec) > 0 ? num(opts.tailSec) : 1.2;
  /** @type {any[]} */
  const issues = [];
  if (Number.isFinite(noiseFloorDb) && noiseFloorDb > -45 && noiseFloorDb < 0) {
    issues.push({ kind: 'noise_floor', value: noiseFloorDb, note: 'astats 测得底噪偏高，建议人声降噪后再听音确认' });
  }
  if (Number.isFinite(highRatio) && highRatio > -6) {
    issues.push({ kind: 'harsh', value: highRatio, note: '5 kHz 以上高频能量偏高，可能有尖锐齿音' });
  }
  if (Number.isFinite(rmsDb) && rmsDb < -28 && (!Number.isFinite(highRatio) || highRatio < -14)) {
    issues.push({ kind: 'far_mic', value: rmsDb, note: '整体音量偏低且高频衰减，疑似远麦录音' });
  }
  const silences = rawSilences(sd.stderr, duration);
  const last = silences.at(-1);
  const silentTail = Boolean(last && Number.isFinite(duration) && duration - last.from >= tailSec && last.from > duration * 0.6);
  if (silentTail) issues.push({ kind: 'silent_tail', atSec: r3(last.from), endSec: r3(duration), value: r3(duration - last.from), note: '结尾无声过长，检查是否漏掉尾句' });
  return {
    ok: true, file, duration: r3(duration), rmsDb: Number.isFinite(rmsDb) ? r3(rmsDb) : null,
    peakDb: Number.isFinite(peakDb) ? r3(peakDb) : null,
    noiseFloorDb: Number.isFinite(noiseFloorDb) ? r3(noiseFloorDb) : null,
    highFreqDb: Number.isFinite(highFreqDb) ? r3(highFreqDb) : null,
    highRatioDb: Number.isFinite(highRatio) ? highRatio : null,
    speechSpans: speech.speechSpans ?? [], silences, silentTail, issues,
    checksRun: ['program', 'frame-sample'],
    unrunChecks: ['subjective-listen'],
  };
}

/**
 * Convert real picture/audio measurements and parsed caption cues into timecoded delivery findings,
 * preserving the evidence boundary: subjective checks are never marked passed by a program scan.
 * @param {{ picture?: any, audio?: any, cues?: any[], file?: string, unrunChecks?: string[] }} input
 */
export function scanDelivery(input = {}) {
  const file = String(input?.file ?? input?.picture?.file ?? input?.audio?.file ?? '');
  /** @type {any[]} */
  const items = [];
  for (const issue of (Array.isArray(input?.picture?.issues) ? input.picture.issues : [])) {
    items.push({ id: `pic-${items.length + 1}`, kind: issue.kind, file, startMs: Math.round(num(issue.atSec) * 1000),
      endMs: Math.round(num(issue.endSec ?? issue.atSec) * 1000), note: issue.note, evidence: 'frame-sample' });
  }
  for (const issue of (Array.isArray(input?.audio?.issues) ? input.audio.issues : [])) {
    items.push({ id: `aud-${items.length + 1}`, kind: issue.kind, file, startMs: Math.round(num(issue.atSec ?? 0) * 1000),
      endMs: Math.round(num(issue.endSec ?? issue.atSec ?? 0) * 1000), note: issue.note, evidence: 'program' });
  }
  const cues = (Array.isArray(input?.cues) ? input.cues : []).filter((c) => c && typeof c === 'object');
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], next = cues[i + 1];
    const text = String(c.text ?? '').trim();
    const start = num(c.start), end = num(c.end);
    if (!text) items.push({ id: `cap-empty-${i + 1}`, kind: 'caption_empty', file, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000), note: '空白字幕，回听后补齐或删除', evidence: 'program' });
    if (i > 0 && text === String(cues[i - 1].text ?? '').trim()) items.push({ id: `cap-dup-${i + 1}`, kind: 'caption_duplicate', file, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000), note: '与上一条字幕重复', evidence: 'program' });
    if (!(end > start)) items.push({ id: `cap-time-${i + 1}`, kind: 'caption_timing', file, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000), note: '字幕时间错位或为空', evidence: 'program' });
    else if (next && num(next.start) < end - 0.02) items.push({ id: `cap-overlap-${i + 1}`, kind: 'caption_overlap', file, startMs: Math.round(num(next.start) * 1000), endMs: Math.round(end * 1000), note: '与下一条字幕时间重叠', evidence: 'program' });
  }
  const unrunChecks = Array.isArray(input?.unrunChecks) ? input.unrunChecks : ['连续观看', '主观听音', '用户认可'];
  return {
    ok: true, file, findings: items,
    pending: items.length + unrunChecks.length,
    unrunChecks,
    evidenceBoundary: ['程序检测', '抽帧', '连续观看', '主观听音', '用户认可'],
    programChecks: ['overexposed', 'underexposed', 'washed_out', 'red_yellow_cast', 'abrupt_cut', 'duplicate_shot', 'noise_floor', 'harsh', 'far_mic', 'silent_tail', 'caption_empty', 'caption_duplicate', 'caption_timing', 'caption_overlap'],
    canLocate: true, canAnnotate: true, canFilter: true,
  };
}
