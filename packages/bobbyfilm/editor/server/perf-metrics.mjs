// @ts-check
/**
 * P05 性能与存储记录（任务书 6）：把本机分析的关键指标留在工程里，便于说明"100 段规模"的真实表现。
 * 只记录时间与计数，不上传、不含素材内容。缓存可重建，校词/人工标签/原片随工程保留，不随缓存清理。
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from 'bobbyfilm/plugin-server';

export const METRICS_FILE = '.bobbyfilm/perf-metrics.json';
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 一次检索延迟样本：把耗时滚动保留最近 200 条，给出均值与最大值。 */
export function pushLatency(metrics, ms) {
  const next = { ...(isRecord(metrics) ? metrics : {}) };
  const samples = Array.isArray(next.latencyMs) ? next.latencyMs : [];
  samples.push(Math.max(0, Math.round(Number(ms) || 0)));
  next.latencyMs = samples.slice(-200);
  const sum = next.latencyMs.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0);
  next.searchCount = (Number(next.searchCount) || 0) + 1;
  next.avgLatencyMs = Math.round(sum / next.latencyMs.length);
  next.maxLatencyMs = Math.max(...next.latencyMs);
  return next;
}

/** 记一次索引完成：首次可搜时间与已索引数。 */
export function markFirstSearchable(metrics, { at = Date.now(), count = 1, startedAt = null } = {}) {
  const next = { ...(isRecord(metrics) ? metrics : {}) };
  next.indexedCount = (Number(next.indexedCount) || 0) + count;
  if (!next.firstSearchableAt) next.firstSearchableAt = at;
  if (startedAt != null && next.firstSearchableMs == null) next.firstSearchableMs = Math.max(0, at - Number(startedAt));
  next.updatedAt = at;
  return next;
}

/**
 * 汇总人可读的指标（含机器配置，由调用方填），不含任何素材内容。
 * @param {Record<string, unknown>} metrics
 */
export function summarize(metrics) {
  const m = isRecord(metrics) ? metrics : {};
  return {
    indexedCount: Number(m.indexedCount) || 0,
    firstSearchableMs: m.firstSearchableMs ?? null,
    searchCount: Number(m.searchCount) || 0,
    avgLatencyMs: m.avgLatencyMs ?? null,
    maxLatencyMs: m.maxLatencyMs ?? null,
    cacheBytes: m.cacheBytes ?? null,
    failedCount: Number(m.failedCount) || 0,
    cancelledCount: Number(m.cancelledCount) || 0,
    machine: m.machine ?? null,
    updatedAt: m.updatedAt ?? null,
  };
}

/** @param {string} root */
export async function readMetrics(root) {
  try { return JSON.parse(await readFile(join(root, METRICS_FILE), 'utf8')); } catch { return {}; }
}
/** @param {string} root @param {Record<string, unknown>} metrics */
export async function writeMetrics(root, metrics) {
  await mkdir(join(root, '.bobbyfilm'), { recursive: true });
  await writeAtomic(join(root, METRICS_FILE), `${JSON.stringify(metrics, null, 2)}\n`);
  return metrics;
}
