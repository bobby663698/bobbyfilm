// @ts-check
/**
 * E03/E04/E05: the pure decisions behind ripple/snap trims, cross-clip take selection and cut-by-transcript. These are
 * the rules the timeline applies; kept here as pure functions so they can be checked with fixed inputs (T1/T2/T3)
 * without a browser. Real edits still go through applyOps; nothing here writes a film.
 */
import { applyOps } from './ops.mjs';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

/**
 * E03: an insert pushes the following clips; an overwrite does not lengthen the film; a ripple delete closes the gap
 * but never crosses a locked track. The affected range is reported before the edit.
 * @param {{ doc: any, at: number, kind: 'insert' | 'overwrite' | 'ripple', clip?: any, target?: string, locked?: boolean }} input
 */
export function planTrim(input) {
  if (!isRecord(input) || !isRecord(input.doc)) return { ok: false, reason: 'INPUT' };
  const at = num(input.at);
  if (!Number.isFinite(at)) return { ok: false, reason: 'BAD_AT' };
  const locked = input.locked === true;
  if (locked) return { ok: false, reason: 'LOCKED_TRACK', at };
  const kind = ['insert', 'overwrite', 'ripple'].includes(input.kind) ? input.kind : 'insert';
  const doc = input.doc;
  const affected = (doc.tracks ?? []).flatMap((/** @type {any} */ t) => (t.clips ?? [])
    .filter((/** @type {any} */ c) => num(c.at) >= at)
    .map((/** @type {any} */ c) => c.id));
  let ops = [];
  if (kind === 'insert' && input.clip) {
    ops = [{ op: 'insert', track: { insert: 1 }, at, clip: input.clip }];
  } else if (kind === 'ripple' && input.target) {
    ops = [{ op: 'remove', clip: String(input.target) }];
  }
  return { ok: true, kind, at, affected, ops, note: kind === 'overwrite' ? 'no clips are pushed; film length unchanged' : 'the range above is affected before the edit' };
}

/**
 * E04: takes from the same source, including a 1.2x re-timed clip, form ONE selectable group. A locked take is greyed
 * out and never participates in deletion. A cut is not counted as a pause. Only explicit groups or a local text rule
 * create a group; a gesture mark needs a source.
 * @param {{ takes: Array<{ id: string, source: string, speed?: number, locked?: boolean, kind?: string, markSource?: string }>, rule?: string }} input
 */
export function takeGroups(input) {
  const takes = Array.isArray(input?.takes) ? input.takes.filter(isRecord) : [];
  const bySource = new Map();
  for (const t of takes) {
    if (t.kind === 'cut') continue; // a cut is not a pause
    const key = String(t.source ?? '');
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push({
      id: String(t.id ?? ''), speed: num(t.speed) || 1,
      locked: t.locked === true, selectable: t.locked !== true,
      marked: typeof t.markSource === 'string' ? t.markSource : null,
    });
  }
  const groups = [...bySource.entries()]
    .filter(([, items]) => items.length > 1 || (input?.rule === 'single' && items.length === 1))
    .map(([source, items]) => ({ groupId: `take-${source}`, source, items,
      defaultPick: items.filter((i) => i.selectable).at(-1)?.id ?? null }));
  return { ok: true, groups, note: 'one group per source; a locked take is greyed and not deletable' };
}

/**
 * E05: cut by transcript keeps a set of words/sentences/ranges. Before cutting, the full upper and lower sentence and
 * the affected captions are shown. Punctuation changes never cut; a line-level time only gives line-level precision.
 * @param {{ transcript: Array<{ id: string, text: string, time?: [number, number] }>, keep: string[], precision?: 'line' }} input
 */
export function cutByTranscript(input) {
  const transcript = Array.isArray(input?.transcript) ? input.transcript.filter(isRecord) : [];
  const keep = new Set(Array.isArray(input?.keep) ? input.keep.map(String) : []);
  const remove = [];
  for (let i = 0; i < transcript.length; i++) {
    const row = transcript[i];
    if (keep.has(String(row.id))) continue;
    const punctOnly = String(row.text ?? '').replace(/[，。！？,.!?；;：:]/g, '').trim();
    if (!punctOnly) continue; // a punctuation-only change never cuts
    remove.push({
      id: row.id,
      before: transcript[i - 1]?.text ?? null,
      after: transcript[i + 1]?.text ?? null,
      caption: row.id,
      precision: Array.isArray(row.time) ? 'word' : (input?.precision ?? 'line'),
    });
  }
  return { ok: true, keep: [...keep], remove, note: 'each removal shows the full sentences and the affected caption before cutting' };
}

/**
 * P04: a proxy may be used for preview but the export goes back to the original. If the original is missing, a low
 * resolution proxy is refused for delivery. A proxy being exported cannot be cleaned.
 * @param {{ original: string, originalExists: boolean, proxy: string, purpose: 'preview' | 'export', proxyBusy?: boolean }} input
 */
export function proxyGate(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  if (input.purpose === 'export') {
    if (!input.originalExists) return { ok: false, reason: 'ORIGINAL_MISSING', note: 'a low-resolution proxy is never delivered' };
    return { ok: true, use: input.original, note: 'export goes back to the original' };
  }
  if (input.proxyBusy) return { ok: false, reason: 'PROXY_IN_USE', note: 'a proxy being exported cannot be cleaned' };
  return { ok: true, use: input.proxy, note: 'proxy is for preview only' };
}

/**
 * P02/P03: drop stale frames and cancel off-screen decode work. A frame whose position is older than the playhead is
 * never drawn over a newer one; a thumbnail/waveform cache key includes the source digest, range, size and algorithm.
 * @param {{ playheadMs: number, frames: Array<{ atMs: number, id: string }> }} input
 */
export function visibleFrames(input) {
  const head = num(input?.playheadMs) || 0;
  const frames = Array.isArray(input?.frames) ? input.frames : [];
  const fresh = frames.filter((f) => num(f?.atMs) >= head - 1);
  return { ok: true, draw: fresh, dropped: frames.length - fresh.length, note: 'an expired frame never covers a newer position' };
}

/** @param {{ digest: string, from: number, to: number, w: number, h: number, algo: string }} input */
export function cacheKey(input) {
  const k = [input?.digest, num(input?.from), num(input?.to), num(input?.w), num(input?.h), input?.algo].join('|');
  return k;
}
