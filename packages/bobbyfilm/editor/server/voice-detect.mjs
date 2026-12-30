// @ts-check
/**
 * Speech detection for music ducking (11): real FFmpeg `silencedetect` output parsed into speech intervals, then
 * editable music gain keyframes (`volumeKeys`). No simulated speech: when ffmpeg is missing or fails the caller
 * gets the real reason and the existing keyframes stay untouched.
 */
import { spawnSync } from 'node:child_process';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/**
 * Parse `silencedetect` lines into silence and speech intervals. Speech is the complement of silence, with
 * short gaps merged so a pause inside a word does not pump the music.
 * @param {string} text @param {{ duration?: number, minSpeech?: number, mergeGap?: number }} [opts]
 * @returns {{ ok: true, silences: { from: number, to: number }[], speechSpans: { from: number, to: number }[], duration: number }}
 */
export function parseSpeech(text, opts = {}) {
  const silences = [];
  let start = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const a = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (a) { start = Number(a[1]); continue; }
    const b = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (b && start !== null) {
      const end = Number(b[1]);
      if (end > start) silences.push({ from: r3(start), to: r3(end) });
      start = null;
    }
  }
  if (start !== null && Number.isFinite(num(opts.duration))) silences.push({ from: r3(start), to: r3(num(opts.duration)) });
  silences.sort((a, b) => a.from - b.from);
  const duration = Number.isFinite(num(opts.duration)) ? num(opts.duration) : silences.at(-1)?.to ?? 0;
  const minSpeech = num(opts.minSpeech) > 0 ? num(opts.minSpeech) : 0.12;
  const mergeGap = num(opts.mergeGap) > 0 ? num(opts.mergeGap) : 0.2;
  const raw = [];
  let at = 0;
  for (const s of silences) {
    if (s.from - at >= minSpeech) raw.push({ from: r3(at), to: r3(s.from) });
    at = Math.max(at, s.to);
  }
  if (duration - at >= minSpeech) raw.push({ from: r3(at), to: r3(duration) });
  /** @type {{ from: number, to: number }[]} */
  const speech = [];
  for (const s of raw) {
    const last = speech.at(-1);
    if (last && s.from - last.to <= mergeGap) last.to = s.to;
    else speech.push({ ...s });
  }
  return { ok: true, silences, speechSpans: speech, duration: r3(duration) };
}

/**
 * Convert speech intervals into editable volume keyframes on a music clip: music dips before speech, stays low
 * through it, and recovers after it. Adjacent intervals closer than `ramp` are merged so the gain never chatters.
 * @param {readonly { from: number, to: number }[]} spans @param {{ musicLevel?: number, ramp?: number, duration?: number }} [opts]
 * @returns {{ ok: true, keys: (number | string)[][], duck: number, speechSpans: { from: number, to: number }[], note: string }}
 */
export function planDuckingKeys(spans, opts = {}) {
  const db = num(opts.musicLevel) ? Math.min(0, Math.max(-60, num(opts.musicLevel))) : -12;
  const duck = r3(10 ** (db / 20));
  const ramp = num(opts.ramp) > 0 ? Math.min(1, num(opts.ramp)) : 0.15;
  /** @type {{ from: number, to: number }[]} */
  const merged = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    if (!(s.to > s.from)) continue;
    const last = merged.at(-1);
    if (last && s.from - last.to <= ramp * 2) last.to = Math.max(last.to, s.to);
    else merged.push({ from: s.from, to: s.to });
  }
  /** @type {(number | string)[][]} */
  const keys = [[0, 1]];
  for (const s of merged) {
    const before = r3(Math.max(0, s.from - ramp));
    if (before > 0) keys.push([before, 1, 'ease-in-out']);
    keys.push([r3(s.from), duck]);
    keys.push([r3(s.to), duck, 'ease-in-out']);
    keys.push([r3(s.to + ramp), 1]);
  }
  if (num(opts.duration) > 0) {
    const end = r3(num(opts.duration));
    if (Number(keys.at(-1)?.[0] ?? 0) < end) keys.push([end, 1]);
  }
  return { ok: true, keys, duck, speechSpans: merged, note: '说话时压低音乐，停顿自然恢复；保留人工关键帧' };
}

/**
 * Run real FFmpeg `silencedetect` on a media file. Returns `{ ok: false, reason }` on any failure; never invents
 * speech intervals. `ffmpeg` can be given by `opts.ffmpeg` or `process.env.BOBBYFILM_FFMPEG` (else PATH).
 * @param {string} file @param {{ noise?: string, silenceDuration?: number, duration?: number, ffmpeg?: string, signal?: AbortSignal }} [opts]
 * @returns {{ ok: true, silences: { from: number, to: number }[], speechSpans: { from: number, to: number }[], duration: number, keys: (number | string)[][], duck: number, note: string } | { ok: false, reason: string }}
 */
export function detectSpeech(file, opts = {}) {
  const bin = opts.ffmpeg || ffmpegBin();
  const noise = typeof opts.noise === 'string' && /^-\d+(?:\.\d+)?(?:dB)?$/.test(opts.noise) ? opts.noise : '-35dB';
  const d = num(opts.silenceDuration) > 0 ? num(opts.silenceDuration) : 0.2;
  const args = ['-hide_banner', '-nostats', '-i', file, '-af', `silencedetect=noise=${noise}:d=${d}`, '-f', 'null', '-'];
  const run = spawnSync(bin, args, { encoding: 'utf8', timeout: opts.signal ? undefined : 120000, signal: opts.signal });
  if (run.error) return { ok: false, reason: String(run.error.message || run.error) };
  const text = `${run.stderr ?? ''}\n${run.stdout ?? ''}`;
  if (run.status !== 0) return { ok: false, reason: text.trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}` };
  const parsed = parseSpeech(text, { duration: opts.duration });
  return { ...parsed, ...planDuckingKeys(parsed.speechSpans, { duration: parsed.duration }) };
}
