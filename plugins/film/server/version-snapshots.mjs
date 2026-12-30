// @ts-check
/**
 * U06: named snapshots over the project's automatic versions. Looking back shows the text as it was at that version;
 * restoring makes a NEW version, so the current edit is not lost. Before a preview copy of a whole project is made the
 * space is checked and the number of simultaneous copies limited; a missing film or an old version is marked, not guessed.
 */
import { randomBytes } from 'node:crypto';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (/** @type {any} */ v) => typeof v === 'string' ? v.trim() : '';

/**
 * A named snapshot records the exact text at that version; looking it back shows that text, never the current one.
 * @param {{ version: string, text: string, name?: string, at?: number }} input
 */
export function namedSnapshot(input) {
  if (!isRecord(input) || !str(input.version)) return { ok: false, reason: 'NO_VERSION' };
  const name = str(input.name) || `snapshot-${input.version}`.slice(0, 80);
  return {
    ok: true,
    id: `snap-${randomBytes(5).toString('hex')}`,
    version: str(input.version),
    name: name.slice(0, 80),
    text: String(input.text ?? ''), // frozen: what the text was at this version
    at: typeof input.at === 'number' ? input.at : Date.now(),
  };
}

/**
 * Restoring a version creates a new version on top of the current one; the current edit is kept aside, never dropped.
 * @param {{ current: string, target: string, currentText: string, targetText: string }} input
 */
export function restoreAsNew(input) {
  if (!isRecord(input) || !str(input.current) || !str(input.target)) return { ok: false, reason: 'NO_VERSION' };
  return {
    ok: true,
    newVersion: `restore-${input.target}-on-${input.current}`.slice(0, 120),
    from: input.target,
    text: String(input.targetText ?? ''),
    keptAside: String(input.currentText ?? ''),
    note: '当前改动会保存为一个版本，不会丢失',
  };
}

/**
 * Before copying a whole project for preview, check real space and cap simultaneous copies. A copy is allowed only
 * when there is room and fewer than the limit exist. Missing media or an old version is reported, not hidden.
 * @param {{ projectBytes: number, freeBytes: number, existingCopies: number, limit?: number, missingMedia?: string[], stale?: boolean }} input
 */
export function previewCopy(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const limit = Number.isInteger(input.limit) ? /** @type {number} */ (input.limit) : 2;
  const need = Number(input.projectBytes) || 0;
  const free = Number(input.freeBytes) || 0;
  const copies = Number(input.existingCopies) || 0;
  if (copies >= limit) return { ok: false, reason: 'TOO_MANY_COPIES', copies, limit };
  if (free < need) return { ok: false, reason: 'NO_ROOM', need, free };
  return {
    ok: true,
    need,
    freeAfter: free - need,
    copiesAfter: copies + 1,
    missingMedia: Array.isArray(input.missingMedia) ? input.missingMedia : [],
    stale: input.stale === true,
  };
}

/**
 * After a simulated power cut, the most recent COMPLETE version is found by clock; a half-written one is skipped.
 * @param {Array<{ version: string, at: number, complete: boolean }>} versions
 */
export function lastComplete(versions) {
  if (!Array.isArray(versions)) return null;
  const complete = versions.filter((v) => v && v.complete === true && typeof v.at === 'number');
  if (!complete.length) return null;
  complete.sort((a, b) => b.at - a.at);
  return complete[0].version;
}
