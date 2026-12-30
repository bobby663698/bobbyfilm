// @ts-check
/**
 * P06 声音细查（任务书 4.2）：在既有长静音之外，补缺轨、爆音、剪口突变、处理延时的确定性提示。
 * 纯本地 ffmpeg + ffprobe，无模型、不外传。可比较独立音轨时给具体依据；混合音轨的
 * "音乐盖词"无法从文件确定，一律标待听、不自动判。
 *
 * 所有结论 status=pending、evidence.human 留人工，检测不置位"已听"。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const SOUND_RULE = '2';
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const toMs = (/** @type {number} */ sec) => Math.round((Number(sec) || 0) * 1000);

/** 从 ffprobe 的 streams 判断缺轨与声道。 */
export function audioTracks(/** @type {any} */ info) {
  const streams = Array.isArray(info?.streams) ? info.streams : [];
  const audio = streams.filter((/** @type {any} */ s) => isRecord(s) && s.codec_type === 'audio');
  return { hasAudio: audio.length > 0, tracks: audio.map((/** @type {any} */ s) => ({ channels: Number(s.channels) || 0, sampleRate: Number(s.sample_rate) || 0, codec: String(s.codec_name ?? '') })) };
}

/** 解析 volumedetect 的 mean_volume / max_volume（dB，负数）。 */
export function parseVolume(/** @type {any} */ stderr) {
  const text = String(stderr ?? '');
  const mean = /mean_volume:\s*([-\d.]+)\s*dB/.exec(text);
  const max = /max_volume:\s*([-\d.]+)\s*dB/.exec(text);
  return { meanDb: mean ? Number(mean[1]) : null, maxDb: max ? Number(max[1]) : null };
}

/**
 * 由指标构造声音 finding。
 * @param {{ hasAudio: boolean, maxDb?: number|null, meanDb?: number|null,
 *          jumps?: {ms:number, deltaDb:number}[], tailSilenceMs?: number, durationMs?: number }} m
 * @param {{ hash: string, rule?: string, clip?: boolean }} ctx
 */
export function soundDetailFindings(m, { hash, rule = SOUND_RULE, clip = false }) {
  const /** @type {any[]} */ out = [];
  const add = (/** @type {string} */ kind, /** @type {number} */ from, /** @type {number} */ to, /** @type {'risk'|'info'} */ severity, /** @type {string} */ detail, /** @type {string} */ human = 'unreadable') => out.push({
    findingId: createHash('sha256').update([hash, rule, kind, from, to].join(':')).digest('hex').slice(0, 16),
    kind, severity, space: 'sound', rangeMs: [from, to],
    evidence: { detail, ms: from, checked: true, human },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });
  if (!m.hasAudio) add('sound-missing-track', 0, 0, 'risk', '成片没有音轨；是否本就应无声请人工确认');
  if (typeof m.maxDb === 'number' && m.maxDb > -0.5) add('sound-clipping', 0, 0, 'risk', `疑似爆音（峰值 ${m.maxDb.toFixed(1)} dB 接近 0 dB）`);
  for (const j of (Array.isArray(m.jumps) ? m.jumps : []).filter(isRecord)) {
    const ms = toMs(j.ms);
    if (Math.abs(Number(j.deltaDb) || 0) > 12) add('sound-cut', ms, ms, 'risk', `音量在 ${(ms / 1000).toFixed(2)}s 附近跳变 ${Number(j.deltaDb).toFixed(1)} dB，疑似剪口突变`);
  }
  if (typeof m.tailSilenceMs === 'number' && m.tailSilenceMs > 800) {
    const duration = Number(m.durationMs) || 0;
    const from = Math.max(0, duration - m.tailSilenceMs);
    add('sound-tail-silence', from, duration, 'info', `结尾静音 ${(m.tailSilenceMs / 1000).toFixed(1)}s，疑似处理延时或未收尾`);
  }
  if (clip) add('sound-music-overSpeech', 0, 0, 'info', '检测到混合音轨，无法从文件确定音乐是否盖过人声，请实际听音', 'unreadable');
  return out;
}

/** 用 ffprobe 读音轨事实。 */
export function probeAudio(/** @type {any} */ file, { ffprobe = 'ffprobe' } = {}) {
  const run = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,channels,sample_rate,codec_name', '-of', 'json', file],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 4 << 20 });
  /** @type {Record<string, any>} */
  let info = {};
  try { info = JSON.parse(run.stdout ?? '{}'); } catch { info = {}; }
  return { ...audioTracks(info), durationMs: toMs(info.format?.duration) };
}

/** 用 volumedetect 读整体音量。 */
export function measureVolume(/** @type {any} */ file, { ffmpeg = 'ffmpeg' } = {}) {
  const run = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 << 20 });
  return parseVolume(`${run.stderr ?? ''}`);
}

/** 分段测 RMS，找相邻窗的音量跳变。 */
export function measureJumps(/** @type {any} */ file, { ffmpeg = 'ffmpeg', windowSec = 1, maxWindows = 120 } = {}) {
  const run = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-i', file,
    '-af', `astats=metadata=1:reset=${Math.round(Number(windowSec) || 1)}`, '-f', 'null', '-'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 32 << 20 });
  const text = `${run.stderr ?? ''}`;
  const levels = [...text.matchAll(/RMS level dB:\s*([-\d.]+)/g)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n)).slice(0, maxWindows);
  const jumps = [];
  for (let i = 1; i < levels.length; i += 1) {
    const delta = levels[i] - levels[i - 1];
    if (Math.abs(delta) > 6) jumps.push({ ms: (i * windowSec) * 1000, deltaDb: delta });
  }
  return jumps;
}

/**
 * 编排一次声音细查。
 * @param {any} file
 * @param {{ hash?: string, ffmpeg?: string, ffprobe?: string, probe?: any, volume?: any, jumps?: any, rule?: string }} [opts]
 */
export async function checkSound(file, { hash, ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', probe = probeAudio, volume = measureVolume, jumps = measureJumps, rule = SOUND_RULE } = {}) {
  const facts = probe(file, { ffprobe });
  const vol = volume(file, { ffmpeg });
  const found = facts.hasAudio ? jumps(file, { ffmpeg }) : [];
  return {
    checked: true,
    tracks: facts.tracks,
    findings: soundDetailFindings({
      hasAudio: facts.hasAudio, ...vol, jumps: found,
      durationMs: facts.durationMs,
    }, { hash: hash ?? '', rule: rule ?? SOUND_RULE, clip: facts.tracks.length > 1 || (facts.tracks[0]?.channels ?? 0) > 2 }),
  };
}
