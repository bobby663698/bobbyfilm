// @ts-check
/**
 * Scene cuts, beat suggestions and flash discrimination (10): real FFmpeg `select=gt(scene,…),showinfo` and
 * `astats/ametadata` output parsed into editable cut points and beat markers. Pure parsers plus a real ffmpeg
 * runner; a failed probe returns the real reason, never fabricated cuts or beats.
 */
import { spawnSync } from 'node:child_process';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/**
 * Parse FFmpeg `showinfo` (with `select='gt(scene,0.3)'`) output into `{ t, score }` candidates.
 * @param {string} text
 */
export function parseSceneScores(text) {
  const out = [];
  let pendingTime = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const t = /pts_time:\s*(-?[\d.]+)/.exec(line);
    if (t) pendingTime = Number(t[1]);
    const s = /lavfi\.scene_score\s*=\s*([\d.]+)/.exec(line);
    if (s && pendingTime !== null && Number.isFinite(pendingTime)) {
      out.push({ t: r3(pendingTime), score: Math.round(Number(s[1]) * 1e6) / 1e6 });
      pendingTime = null;
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Separate real cuts from a brief flash: two lone candidates within `flashGap` are one flash and suppressed;
 * three or more consecutive rapid candidates are a fast-cut sequence and all are kept. Long shots have no
 * candidates at all and are untouched.
 * @param {readonly { t: number, score: number }[]} candidates
 * @param {{ flashGap?: number, minScore?: number }} [opts]
 */
export function splitScenes(candidates, opts = {}) {
  const gap = num(opts.flashGap) > 0 ? num(opts.flashGap) : 0.12;
  const minScore = num(opts.minScore) > 0 ? num(opts.minScore) : 0.3;
  const kept = candidates.filter((c) => c.score >= minScore).sort((a, b) => a.t - b.t);
  /** @type {{ t: number, score: number }[][]} */
  const groups = [];
  for (const c of kept) {
    const last = groups.at(-1);
    const prev = last?.at(-1);
    if (last && prev && c.t - prev.t <= gap) last.push(c);
    else groups.push([c]);
  }
  const cuts = [];
  let flashes = 0;
  for (const g of groups) {
    if (g.length >= 3) cuts.push(...g);
    else if (g.length === 2) {
      /* a single bright flash: two close scores that return to the same shot, not a two-cut sequence */
      if (Math.abs(g[0].score - g[1].score) <= 0.15) flashes += 1;
      else cuts.push(...g);
    } else cuts.push(...g);
  }
  return { ok: true, cuts, flashes, fastSequences: groups.filter((g) => g.length >= 3).length,
    note: '快速剪切保留每个切点；短暂闪光不误切；切分可撤销' };
}

/**
 * Parse `astats` + `ametadata=print` output into RMS energy samples `[t, dB]`.
 * @param {string} text
 */
export function parseEnergy(text) {
  const out = [];
  let pendingTime = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const t = /pts_time:\s*(-?[\d.]+)/.exec(line);
    if (t) pendingTime = Number(t[1]);
    const db = /lavfi\.astats\.Overall\.RMS_level\s*=\s*(-?[\d.]+|inf|-inf)/.exec(line);
    if (db && pendingTime !== null && Number.isFinite(pendingTime)) {
      const v = Number(db[1]);
      if (Number.isFinite(v)) out.push({ t: r3(pendingTime), db: v });
      pendingTime = null;
    }
  }
  return out;
}

/**
 * Suggest beat cut points from energy-envelope peaks (no music theory claim, every marker editable).
 * @param {readonly { t: number, db: number }[]} samples
 * @param {{ minGap?: number, thresholdDb?: number }} [opts]
 */
export function beatCuts(samples, opts = {}) {
  if (!samples.length) return { ok: true, beats: [], thresholdDb: null };
  const gap = num(opts.minGap) > 0 ? num(opts.minGap) : 0.25;
  const db = samples.map((s) => s.db);
  const mean = db.reduce((a, b) => a + b, 0) / db.length;
  const threshold = num(opts.thresholdDb) ? num(opts.thresholdDb) : mean + 3;
  /** @type {{ t: number, db: number }[]} */
  const beats = [];
  for (let i = 1; i < samples.length - 1; i++) {
    const s = samples[i];
    if (s.db < threshold || s.db < samples[i - 1].db || s.db < samples[i + 1].db) continue;
    const last = beats.at(-1);
    if (last && s.t - last.t < gap) {
      if (s.db > last.db) beats[beats.length - 1] = { t: s.t, db: s.db };
    } else beats.push({ t: s.t, db: s.db });
  }
  return { ok: true, beats: beats.map((b) => b.t), thresholdDb: Math.round(threshold * 100) / 100,
    note: '按能量包络峰值建议切点，可人工修改' };
}

/** @param {string} bin @param {string[]} args @param {AbortSignal | undefined} signal
 * @returns {{ ok: true, text: string } | { ok: false, reason: string }}
 */
function runFfmpeg(bin, args, signal) {
  const run = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: signal ? undefined : 180000, signal });
  if (run.error) return { ok: false, reason: String(run.error.message || run.error) };
  const text = `${run.stderr ?? ''}\n${run.stdout ?? ''}`;
  if (run.status !== 0) return { ok: false, reason: text.trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}` };
  return { ok: true, text };
}

/**
 * Detect cuts in a real file with FFmpeg's scene score, then separate flashes from rapid cuts.
 * @param {string} file @param {{ threshold?: number, flashGap?: number, ffmpeg?: string, signal?: AbortSignal }} [opts]
 */
export function detectScenes(file, opts = {}) {
  const bin = opts.ffmpeg || ffmpegBin();
  const threshold = num(opts.threshold) > 0 ? Math.min(1, num(opts.threshold)) : 0.3;
  const run = runFfmpeg(bin, ['-hide_banner', '-nostats', '-i', file, '-vf',
    `select='gt(scene,${threshold})',metadata=print:key=lavfi.scene_score`, '-f', 'null', '-'], opts.signal);
  if (!run.ok) return run;
  return splitScenes(parseSceneScores(run.text), { flashGap: opts.flashGap, minScore: threshold });
}

/**
 * Detect beat suggestions from a real file's audio energy envelope.
 * @param {string} file @param {{ minGap?: number, ffmpeg?: string, signal?: AbortSignal }} [opts]
 */
export function detectBeats(file, opts = {}) {
  const bin = opts.ffmpeg || ffmpegBin();
  const run = runFfmpeg(bin, ['-hide_banner', '-nostats', '-i', file, '-af', 'astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level', '-f', 'null', '-'], opts.signal);
  if (!run.ok) return run;
  return beatCuts(parseEnergy(run.text), { minGap: opts.minGap });
}
