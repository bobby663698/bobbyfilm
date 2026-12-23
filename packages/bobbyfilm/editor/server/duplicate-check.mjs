// @ts-check
/**
 * P05 重复素材与重录（任务书 3.2）：分开判断三种不同的"重复"，只推荐、不自动删源、不替用户选定版本。
 *  - 文件完全重复：整文件 SHA-256 相同（assetIdentity 的 hash）；
 *  - 相似画面：代表帧的差值哈希 dHash 汉明距离在阈值内（同款不同件也会被判相似，故只作提示）；
 *  - 同一句多次录制：不同素材却念出同一句已校台词（文本归一化相等）。
 * 关联同一原片在时间线里的不同实例由调用方给出 instances，这里只做归组与证据。
 */
import { createHash } from 'node:crypto';

export const DUPLICATE_RULE = '1';
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 差值哈希：9x8 灰度图逐行比较相邻像素，输出 64 位大整数的十六进制串。
 * @param {Uint8Array | number[]} gray
 * @param {number} w
 * @param {number} h
 */
export function dHash(gray, w, h) {
  const DW = 9, DH = 8;
  const small = new Uint8Array(DW * DH);
  if (w > 0 && h > 0 && gray.length >= w * h) {
    for (let y = 0; y < DH; y += 1) {
      const sy = Math.min(h - 1, Math.floor((y * h) / DH));
      for (let x = 0; x < DW; x += 1) {
        const sx = Math.min(w - 1, Math.floor((x * w) / DW));
        small[y * DW + x] = gray[sy * w + sx];
      }
    }
  }
  let bits = '';
  for (let y = 0; y < DH; y += 1) {
    for (let x = 0; x < DW - 1; x += 1) bits += small[y * DW + x] > small[y * DW + x + 1] ? '1' : '0';
  }
  return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
}

/** 两个 hex 哈希的汉明距离（按位）。
 * @param {string} a
 * @param {string} b
 */
export function hamming(a, b) {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** 台词归一化：小写、去标点与空白，只留字母数字与中日韩文字。
 * @param {unknown} text
 */
export function normalizeLine(text) {
  return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').trim();
}

/**
 * 归组：完全重复、相似画面、同一句重录。
 * @param {{ assets?: { assetId: string, hash: string, rel?: string, dHash?: string }[],
 *          lines?: { assetId: string, text: string, startMs?: number, endMs?: number }[],
 *          threshold?: number }} [input]
 */
export function groupDuplicates({ assets = [], lines = [], threshold = 8 } = {}) {
  /** @type {Record<string, unknown>[]} */
  const list = (Array.isArray(assets) ? assets : []).filter(isRecord);
  /** @type {Map<string, string[]>} */
  const exact = new Map();
  for (const a of list) {
    const key = String(a.hash ?? '');
    if (!key) continue;
    let ids = exact.get(key);
    if (!ids) { ids = []; exact.set(key, ids); }
    ids.push(String(a.assetId ?? ''));
  }
  const exactGroups = [...exact.entries()].filter(([, ids]) => ids.length > 1)
    .map(([hash, ids]) => ({ kind: 'exact', hash, assets: ids }));

  const withHash = list.filter((a) => typeof a.dHash === 'string');
  const similar = [];
  for (let i = 0; i < withHash.length; i += 1) {
    for (let j = i + 1; j < withHash.length; j += 1) {
      const a = withHash[i], b = withHash[j];
      if (a.hash === b.hash) continue; // 完全相同已单列
      const dist = hamming(String(a.dHash), String(b.dHash));
      if (dist <= threshold) similar.push({ kind: 'similar', a: String(a.assetId), b: String(b.assetId), distance: dist, threshold });
    }
  }

  /** @type {Map<string, { assetId: string, startMs: number }[]>} */
  const byText = new Map();
  for (const line of (Array.isArray(lines) ? lines : []).filter(isRecord)) {
    const key = normalizeLine(line.text);
    if (!key) continue;
    let owners = byText.get(key);
    if (!owners) { owners = []; byText.set(key, owners); }
    const assetId = String(line.assetId ?? '');
    if (!owners.some((o) => o.assetId === assetId)) owners.push({ assetId, startMs: Number(line.startMs) || 0 });
  }
  const rerecord = [...byText.entries()]
    .filter(([, owners]) => new Set(owners.map((o) => o.assetId)).size > 1)
    .map(([text, owners]) => ({ kind: 'rerecord', text: text.slice(0, 120), takes: owners }));

  return { exact: exactGroups, similar, rerecord };
}

/**
 * 把归组结果变成推荐 finding（不自动删、不替用户选）。
 * @param {ReturnType<typeof groupDuplicates>} groups
 * @param {{ hash: string, rule?: string }} ctx
 */
export function duplicateFindings(groups, { hash, rule = DUPLICATE_RULE }) {
  /** @type {{ findingId: string, kind: string, severity: string, space: string, rangeMs: number[], evidence: Record<string, unknown>, status: string, reviewer: null, ruleVersion: string, outputHash: string }[]} */
  const out = [];
  const add = (/** @type {string} */ kind, /** @type {string} */ detail, /** @type {string[]} */ refs) => out.push({
    findingId: createHash('sha256').update([hash, rule, kind, ...refs].join(':')).digest('hex').slice(0, 16),
    kind, severity: 'info', space: 'content', rangeMs: [0, 0],
    evidence: { detail, refs, checked: true, human: 'unreadable' },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });
  for (const g of groups.exact) add('duplicate-exact', `文件完全相同（同一内容摘要），可并排核对后由你决定保留哪份：${g.assets.join('、')}`, g.assets);
  for (const g of groups.similar) add('duplicate-similar', `画面相似（dHash 距离 ${g.distance}/${g.threshold}），可能是同款不同件，请人工比对动作与台词：${g.a} / ${g.b}`, [g.a, g.b]);
  for (const g of groups.rerecord) add('duplicate-rerecord', `同一句台词有多个录制版本，请试听后自行选定：${g.text}`, g.takes.map((t) => `${t.assetId}@${t.startMs}`));
  return out;
}

/**
 * 对一组素材的现有代表帧算 dHash（代表帧来自 shot still 或调用方抽帧）。
 * @param {{ assetId: string, hash?: string, rel?: string, gray?: Uint8Array, w?: number, h?: number }[]} entries
 */
export function attachHashes(entries) {
  return (Array.isArray(entries) ? entries : []).filter(isRecord).map((e) => ({
    assetId: String(e.assetId),
    hash: typeof e.hash === 'string' ? e.hash : '',
    rel: typeof e.rel === 'string' ? e.rel : undefined,
    dHash: e.gray ? dHash(new Uint8Array(e.gray), Number(e.w) || 0, Number(e.h) || 0) : undefined,
  }));
}
