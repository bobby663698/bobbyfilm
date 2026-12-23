// @ts-check
/**
 * P05 质量判断（任务书 3.2）：在原片复核模糊、抖动、过曝等风险，并说明检测范围。
 * 纯本地、无模型：ffmpeg 把代表帧抽成 64x36 灰度图，JS 算拉普拉斯方差（模糊）、
 * 高亮像素占比（过曝）、相邻帧灰度均值跳变（抖动）。
 *
 * 边界：代理图不决定最终清晰度；抖动只报"疑似"，有意运动由人保留；检测结论一律
 * status=pending、留人工确认，不替用户定性、不置位"已看过"。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

/** 规则版本：改阈值或类别就加一。 */
export const QUALITY_RULE = '1';
const W = 64, H = 36;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 一条质量 finding 的稳定 ID。
 * @param {string} hash @param {string} rule @param {string} kind @param {number} ms
 */
export function qualityId(hash, rule, kind, ms) {
  return createHash('sha256').update([hash, rule, kind, ms].join(':')).digest('hex').slice(0, 16);
}

/**
 * 单帧统计：均值、拉普拉斯方差（模糊度）、高亮像素占比（过曝）。
 * gray 是长度 w*h 的灰度字节数组，允许任意尺寸；阈值判定在归一化尺度上做。
 * @param {Uint8Array} gray @param {number} w @param {number} h
 */
export function frameStats(gray, w, h) {
  const n = w * h;
  if (!(n > 0) || gray.length < n) return { mean: 0, laplacian: 0, overexposed: 0 };
  let sum = 0, hot = 0;
  for (let i = 0; i < n; i += 1) { const v = gray[i]; sum += v; if (v >= 250) hot += 1; }
  const at = (/** @type {number} */ x, /** @type {number} */ y) => gray[y * w + x];
  let lap = 0, lap2 = 0, lapN = 0;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const v = 4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1);
      lap += v; lap2 += v * v; lapN += 1;
    }
  }
  const mean = sum / n;
  const variance = lapN ? lap2 / lapN - (lap / lapN) ** 2 : 0;
  return { mean, laplacian: Math.max(0, variance), overexposed: hot / n };
}

/** 把任意灰度帧降采样到 W*H，便于分辨率无关的阈值判定。
 * @param {Uint8Array} gray @param {number} w @param {number} h
 */
export function downsample(gray, w, h) {
  const out = new Uint8Array(W * H);
  if (!(w > 0 && h > 0) || gray.length < w * h) return out;
  for (let y = 0; y < H; y += 1) {
    const sy = Math.min(h - 1, Math.floor((y * h) / H));
    for (let x = 0; x < W; x += 1) {
      const sx = Math.min(w - 1, Math.floor((x * w) / W));
      out[y * W + x] = gray[sy * w + sx];
    }
  }
  return out;
}

/**
 * 一组代表帧 → 质量 findings。
 * @param {{ ms: number, gray: Uint8Array, w: number, h: number }[]} frames
 * @param {{ hash: string, rule?: string, fps?: number, thresholds?: { blur?: number, overexposed?: number, shake?: number } }} ctx
 */
export function qualityFindings(frames, ctx) {
  const { hash, rule = QUALITY_RULE, fps = 30 } = ctx;
  const th = { blur: 60, overexposed: 0.12, shake: 55, ...(ctx.thresholds ?? {}) };
  const list = (Array.isArray(frames) ? frames : []).filter(isRecord)
    .map((f) => {
      const g = downsample(new Uint8Array(f.gray), Number(f.w) || W, Number(f.h) || H);
      return { ms: Math.round(Number(f.ms) || 0), ...frameStats(g, W, H) };
    })
    .sort((a, b) => a.ms - b.ms);
  /** @type {{ findingId: string, kind: string, severity: string, space: string, rangeMs: number[], evidence: Record<string, unknown>, status: string, reviewer: null, ruleVersion: string, outputHash: string }[]} */
  const out = [];
  const add = (/** @type {string} */ kind, /** @type {number} */ ms, /** @type {'risk'|'info'} */ severity, /** @type {string} */ detail) => out.push({
    findingId: qualityId(hash, rule, kind, ms), kind, severity, space: 'film',
    rangeMs: [ms, ms], evidence: { detail, ms, fps, checked: true, human: 'unreadable' },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });
  for (const f of list) {
    if (f.laplacian < th.blur) add('quality-blur', f.ms, 'info', `画面疑似模糊（拉普拉斯方差 ${f.laplacian.toFixed(1)} < ${th.blur}）；代理图仅供复核，清晰度以原片为准`);
    if (f.overexposed > th.overexposed) add('quality-overexposed', f.ms, 'risk', `疑似过曝（高亮像素 ${(f.overexposed * 100).toFixed(1)}% > ${(th.overexposed * 100).toFixed(0)}%）`);
  }
  for (let i = 1; i < list.length; i += 1) {
    const jump = Math.abs(list[i].mean - list[i - 1].mean);
    if (jump > th.shake) add('quality-shake', list[i].ms, 'info', `相邻代表帧灰度均值跳变 ${jump.toFixed(1)}，疑似抖动或有意运动，请人工确认`);
  }
  return out;
}

/** 用 ffmpeg 从文件抽一组灰度代表帧（pipe，无临时文件）。
 * @param {string} file
 * @param {{ times?: number[], ffmpeg?: string, w?: number, h?: number }} [options]
 */
export async function readFrames(file, { times = [0], ffmpeg = 'ffmpeg', w = W, h = H } = {}) {
  const frames = [];
  for (const t of times) {
    const run = spawnSync(ffmpeg, ['-v', 'error', '-ss', String(Math.max(0, Number(t) || 0)), '-i', file,
      '-frames:v', '1', '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', 'pipe:1'],
      { maxBuffer: 8 << 20, windowsHide: true });
    if (run.error || run.status !== 0 || !Buffer.isBuffer(run.stdout) || run.stdout.length < w * h) continue;
    frames.push({ ms: Math.round((Number(t) || 0) * 1000), gray: new Uint8Array(run.stdout.subarray(0, w * h)), w, h });
  }
  return frames;
}

/** 编排一次质量检查：读帧 + 判定。runner 可注入以免单测依赖 ffmpeg。
 * @param {string} file
 * @param {{ hash?: string, times?: number[], ffmpeg?: string, read?: typeof readFrames, rule?: string, thresholds?: { blur?: number, overexposed?: number, shake?: number } }} [options]
 */
export async function checkQuality(file, { hash = '', times = [0, 1, 2], ffmpeg = 'ffmpeg', read = readFrames, rule = QUALITY_RULE, thresholds } = {}) {
  const frames = await read(file, { times, ffmpeg });
  return {
    checked: frames.length > 0,
    frames: frames.length,
    findings: qualityFindings(frames, { hash, rule, ...(thresholds ? { thresholds } : {}) }),
  };
}

export const qualityInternals = { W, H, frameStats, downsample };
