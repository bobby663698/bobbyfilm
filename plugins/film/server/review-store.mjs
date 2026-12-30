// @ts-check
/**
 * The审片 reports of a project, kept in `.bobbyfilm/reviews.json`, keyed by the id of an output this project actually
 * made (an export job id or a preview id). Each saved report is bound to the content hash of the file it watched.
 * Re-export the film and a new hash arrives: the old report stays under its own hash as history, for comparison only,
 * and never passes its watched/listened marks to the new file. This is A06.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, TOOL_DIR, writeAtomic } from 'bobbyfilm/plugin-server';
import { appliesTo, markFinding } from './review.mjs';

const FILE = `${TOOL_DIR}/reviews.json`;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * @param {string} root
 * @returns {Promise<Record<string, Record<string, unknown>[]>>} outputId -> reports, newest first
 */
export async function readReviews(root) {
  try {
    const raw = JSON.parse(await readFile(join(root, FILE), 'utf8'));
    const out = /** @type {Record<string, Record<string, unknown>[]>} */ ({});
    if (isRecord(raw?.reports)) {
      for (const [id, list] of Object.entries(raw.reports)) {
        if (Array.isArray(list)) out[id] = list.filter(isRecord);
      }
    }
    return out;
  } catch { return {}; }
}

/** @param {string} root @param {string} outputId @returns {Promise<Record<string, unknown>[]>} */
export async function reportsOf(root, outputId) {
  const all = await readReviews(root);
  return all[outputId] ?? [];
}

/**
 * Save a report. If the same output id + content hash + rule version was already watched, keep that one (so a reload
 * does not pile up duplicates and its human marks survive). A different hash is a new run pushed to the front; the
 * older runs stay as history, still bound to the old file.
 * @param {string} root @param {Record<string, unknown>} report
 * @returns {Promise<{ report: Record<string, unknown>, changed: boolean }>}
 */
export async function saveReport(root, report) {
  if (!isRecord(report) || typeof report.outputId !== 'string' || typeof report.outputHash !== 'string') {
    throw new HttpError(400, 'review: { outputId, outputHash, findings }');
  }
  const id = report.outputId;
  const all = await readReviews(root);
  const list = all[id] ?? [];
  const same = list.find((r) => r.outputHash === report.outputHash && (r.ruleVersion ?? '1') === (report.ruleVersion ?? '1'));
  if (same) return { report: same, changed: false };
  const next = [report, ...list].slice(0, 20);
  all[id] = next;
  await mkdir(join(root, TOOL_DIR), { recursive: true });
  await writeAtomic(join(root, FILE), `${JSON.stringify({ reports: all }, null, 2)}\n`);
  return { report, changed: true };
}

/**
 * The live report for an output: it describes the file whose hash is given. When the file changed, `live` is null
 * and `history` holds the earlier reports for comparison; no watched/listened mark is inherited.
 * @param {string} root @param {string} outputId @param {string} hash @param {string} rule
 */
export async function reviewFor(root, outputId, hash, rule) {
  const list = await reportsOf(root, outputId);
  const live = list.find((r) => appliesTo(r, hash, rule)) ?? null;
  return { live, history: list.filter((r) => r !== live) };
}

/**
 * Append extra findings (e.g. P05×P06 link hints) to the live report of an output. Only on the report that still
 * describes the given hash+rule; duplicates by findingId are dropped so a reload does not pile up. Human checks are
 * untouched. @param {string} root @param {string} outputId @param {string} hash @param {string} rule
 * @param {Record<string, unknown>[]} extra
 */
export async function appendFindings(root, outputId, hash, rule, extra) {
  const all = await readReviews(root);
  const list = all[outputId] ?? [];
  const index = list.findIndex((r) => appliesTo(r, hash, rule));
  if (index < 0) throw Object.assign(new Error('no report for this file yet'), { code: 'NO_REPORT' });
  const report = list[index];
  const existing = new Set((Array.isArray(report.findings) ? report.findings : []).map((f) => f?.findingId));
  const output = isRecord(report.output) ? report.output : null;
  /* appended hints carry the same real rate and length as the rest of the report (CUT19) */
  const add = (Array.isArray(extra) ? extra : []).filter(isRecord).filter((f) => !existing.has(f.findingId))
    .map((f) => (output && isRecord(f.evidence)
      ? { ...f, evidence: { ...f.evidence, fps: f.evidence.fps ?? output.fps, durationMs: f.evidence.durationMs ?? output.durationMs } } : f));
  const updated = { ...report, findings: [...(Array.isArray(report.findings) ? report.findings : []), ...add] };
  const next = [...list];
  next[index] = updated;
  all[outputId] = next;
  await mkdir(join(root, TOOL_DIR), { recursive: true });
  await writeAtomic(join(root, FILE), `${JSON.stringify({ reports: all }, null, 2)}\n`);
  return { report: updated, added: add.length };
}

/**
 * Mark one finding on the live report of an output. Refuses to mark a stale report: re-export first and watch the new
 * file. @param {string} root @param {string} outputId @param {string} hash @param {string} rule
 */
export async function markOnLive(root, outputId, hash, rule, /** @type {any} */ findingId, /** @type {any} */ decision) {
  const all = await readReviews(root);
  const list = all[outputId] ?? [];
  const index = list.findIndex((r) => appliesTo(r, hash, rule));
  if (index < 0) throw Object.assign(new Error('no report for this file yet'), { code: 'NO_REPORT' });
  const updated = markFinding(list[index], findingId, decision);
  const next = [...list];
  next[index] = updated;
  all[outputId] = next;
  await mkdir(join(root, TOOL_DIR), { recursive: true });
  await writeAtomic(join(root, FILE), `${JSON.stringify({ reports: all }, null, 2)}\n`);
  return updated;
}
