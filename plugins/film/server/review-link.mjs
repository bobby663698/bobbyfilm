// @ts-check
/**
 * P05 × P06 联动（任务书第 4 步 / A12）：把素材侧证据（台词、画面、实物、重复）与成片审片对照，
 * 给出"说到 X 但没拍到 / 拍到但用的不是确认实物 / 字幕遮挡待人工核对"这类可核对线索。
 * 只做证据对照：缺证据就标待核，绝不从台词推断动作、不替用户定性、不置位人工结论。
 */
import { createHash } from 'node:crypto';

export const LINK_RULE = '1';
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const norm = (/** @type {string} */ s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const toMs = (/** @type {number} */ n) => Math.round(Number(n) || 0);

/**
 * @param {{ hash?: string, rule?: string,
 *          wordHits?: { text?: string, sourceMs?: number[] }[],
 *          pictureHits?: { manual?: string, action?: string, itemId?: string, itemRelation?: string, sourceMs?: number[] }[],
 *          duplicates?: { kind: string, a?: string, b?: string }[],
 *          captionCues?: { startMs?: number, endMs?: number, text?: string }[] }} [input]
 */
export function linkFindings({ hash, rule = LINK_RULE, wordHits = [], pictureHits = [], duplicates = [], captionCues = [] } = {}) {
  const /** @type {any[]} */ out = [];
  const add = (/** @type {string} */ kind, /** @type {number} */ from, /** @type {number} */ to, /** @type {string} */ detail) => out.push({
    findingId: createHash('sha256').update([hash, rule, kind, from, to, detail].join(':')).digest('hex').slice(0, 16),
    kind, severity: 'info', space: 'content', rangeMs: [from, to],
    evidence: { detail, ms: from, checked: true, human: 'unreadable' },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });

  const words = /** @type {any[]} */ ((Array.isArray(wordHits) ? wordHits : []).filter(isRecord));
  const pics = /** @type {any[]} */ ((Array.isArray(pictureHits) ? pictureHits : []).filter(isRecord));

  /* 说到开扣/拉链等动作，却没有对应的画面证据：资料不足，标待核，不推断动作。 */
  const ACTION_WORDS = /clasp|zipper|unzip|open|inside|包扣|拉链|打开|内部/i;
  for (const w of words) {
    const text = String(w.text ?? '');
    if (!ACTION_WORDS.test(text)) continue;
    const from = toMs(w.sourceMs?.[0]);
    const to = toMs(w.sourceMs?.[1] ?? from);
    const hasPicture = pics.some((p) => {
      const label = `${String(p.action ?? '')} ${String(p.manual ?? '')}`;
      return ACTION_WORDS.test(label) && Math.abs(toMs(p.sourceMs?.[0]) - from) <= 3000;
    });
    if (!hasPicture) add('link-said-not-shot', from, to, `台词提到动作（${text.slice(0, 48)}），但近 3 秒内没有对应画面证据；请到原片核对，暂不判定动作是否拍到`);
  }

  /* 画面命中带实物关系却不是确认同件：可能是同款不同件，提示人工核对。 */
  for (const p of pics) {
    const relation = String(p.itemRelation ?? '');
    if (relation && relation !== 'same-item') {
      const from = toMs(p.sourceMs?.[0]);
      add('link-wrong-item', from, from, `画面命中的实物关系为「${relation}」，不是确认的同一件；请在原片核对是否用错实物`);
    }
  }

  /* 重复/重录线索：只提示对照，不自动选定。 */
  for (const d of (Array.isArray(duplicates) ? duplicates : []).filter(isRecord)) {
    if (d.kind === 'similar' || d.kind === 'rerecord') {
      add('link-duplicate', 0, 0, `发现${d.kind === 'similar' ? '相似画面（可能同款不同件）' : '同一句多次录制'}，请试听比对后再决定是否替换`);
    }
  }

  /* 字幕遮挡无法从文件确定，一律留人工。 */
  for (const c of /** @type {any[]} */ ((Array.isArray(captionCues) ? captionCues : []).filter(isRecord))) {
    const from = toMs(c.startMs), to = toMs(c.endMs);
    if (to > from && ACTION_WORDS.test(String(c.text ?? ''))) {
      add('link-caption-occlusion', from, to, `字幕出现在可能的动作区间（${String(c.text ?? '').slice(0, 40)}）；请连续观看核对是否遮挡关键动作，程序不代判`);
    }
  }
  return out;
}
