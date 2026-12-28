// @ts-check
/**
 * Corrupted timeline isolation and recovery of the last valid version (batch 4 · 15).
 *
 * A damaged `bobbyfilm.html` is moved aside into `.bobbyfilm/quarantine/` (never deleted), then history is read
 * newest-first to find the last version whose film document is valid. That version is checked out so the other
 * projects and the rest of this project are untouched. A quarantined file can be restored explicitly for review.
 */
import { mkdir, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';
import { ready, log, checkoutVersion } from './history.mjs';
import { readVersion, versionView } from './history-store.mjs';

export const FILM_FILE = 'bobbyfilm.html';
export const QUARANTINE_DIR = '.bobbyfilm/quarantine';
const QUARANTINE_INDEX = 'quarantine.json';
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const jsonThenTrue = (/** @type {any} */ res, /** @type {number} */ status, /** @type {unknown} */ body) => { json(res, status, body); return true; };

/**
 * Validate a film document's structure without executing it. Returns the concrete reason on failure.
 * @param {string} text
 */
export function validateTimeline(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'EMPTY_TIMELINE' };
  if (text.includes('\0')) return { ok: false, reason: 'BINARY_CONTENT' };
  const hasSection = /<section\b/i.test(text);
  const hasHtml = /<html\b/i.test(text);
  if (!hasSection && !hasHtml) return { ok: false, reason: 'NO_FILM_ROOT' };
  const opens = (text.match(/<(script|style)\b/gi) || []).length;
  const closes = (text.match(/<\/\s*(script|style)\s*>/gi) || []).length;
  if (opens > closes) return { ok: false, reason: 'UNCLOSED_SCRIPT_OR_STYLE' };
  if (hasSection && !/<\/section\s*>/i.test(text)) return { ok: false, reason: 'UNCLOSED_SECTION' };
  if (hasHtml && !/<\/html\s*>/i.test(text)) return { ok: false, reason: 'UNCLOSED_HTML' };
  for (const m of text.matchAll(/\bdata-([a-z0-9-]+)="([^"]*)"/gi)) {
    if (!/^(\{|\|)/.test(m[2].trim())) continue;
    try { JSON.parse(m[2].replace(/^'/, '').replace(/'$/, '')); }
    catch { return { ok: false, reason: `BAD_DATA_ATTR:data-${m[1]}` }; }
  }
  return { ok: true };
}

/** @param {string} root */
export async function checkTimeline(root) {
  try {
    const text = await readFile(join(root, FILM_FILE), 'utf8');
    return validateTimeline(text);
  } catch (e) {
    return { ok: false, reason: /** @type {any} */ (e)?.code === 'ENOENT' ? 'MISSING_TIMELINE' : String(/** @type {any} */ (e)?.message ?? e) };
  }
}

/** @param {string} root */
const indexPath = (root) => join(root, QUARANTINE_DIR, QUARANTINE_INDEX);
/** @param {string} root */
export async function readQuarantine(root) {
  try {
    const doc = JSON.parse(await readFile(indexPath(root), 'utf8'));
    return Array.isArray(doc?.items) ? doc.items : [];
  } catch (e) {
    if (/** @type {any} */ (e)?.code === 'ENOENT') return [];
    return [];
  }
}

/**
 * Move the damaged film aside without deleting it; keeps the reason, size and original path in quarantine.json.
 * @param {string} root @param {{ reason?: string, now?: () => number }} [opts]
 */
export async function isolateTimeline(root, opts = {}) {
  const stamp = new Date(opts.now?.() ?? Date.now()).toISOString().replace(/[:.]/g, '-');
  const dir = join(root, QUARANTINE_DIR);
  await mkdir(dir, { recursive: true });
  const name = `${stamp}-${FILM_FILE}`;
  const from = join(root, FILM_FILE);
  const text = await readFile(from, 'utf8').catch(() => null);
  if (text === null) return { ok: false, reason: 'NO_TIMELINE_TO_ISOLATE', isolated: false };
  const check = validateTimeline(text);
  if (check.ok) return { ok: false, reason: 'TIMELINE_IS_VALID', isolated: false };
  await rename(from, join(dir, name));
  const item = { name, file: FILM_FILE, reason: opts.reason || check.reason, at: new Date(opts.now?.() ?? Date.now()).toISOString(), bytes: text ? Buffer.byteLength(text) : 0 };
  const items = [...await readQuarantine(root), item];
  await writeAtomic(indexPath(root), `${JSON.stringify({ version: 1, items }, null, 2)}\n`);
  return { ok: true, isolated: true, item, quarantine: items };
}

/**
 * Walk history newest-first, check each version's `bobbyfilm.html` with `validateTimeline`, and return the first
 * valid commit. Invalid versions are listed with reasons so nothing is silently discarded.
 * @param {string} root
 */
export async function findLastValidVersion(root) {
  const repo = await ready(root);
  const { versions } = await log(root, { limit: 200 });
  const skipped = [];
  for (const v of versions) {
    const commit = String(v.commit ?? v.id ?? '');
    if (!commit) continue;
    try {
      const tree = await readVersion(repo, commit);
      const text = await versionView(repo, tree, null).text(FILM_FILE);
      const check = validateTimeline(text ?? '');
      if (check.ok) return { ok: true, commit, skipped };
      skipped.push({ commit, reason: check.reason });
    } catch (e) {
      skipped.push({ commit, reason: String(/** @type {any} */ (e)?.message ?? e) });
    }
  }
  return { ok: false, reason: 'NO_VALID_VERSION', skipped };
}

/**
 * Full recovery: isolate the damaged timeline, find the last valid version, check it out. Only this project's
 * film document is changed; other projects are never touched.
 * @param {string} root
 */
export async function recoverTimeline(root) {
  const isolated = await isolateTimeline(root);
  if (!isolated.ok && isolated.reason !== 'TIMELINE_IS_VALID' && isolated.reason !== 'NO_TIMELINE_TO_ISOLATE') return isolated;
  const found = await findLastValidVersion(root);
  if (!found.ok) return { ok: false, reason: found.reason, isolated: isolated.isolated, skipped: found.skipped };
  /* the damaged film was already put in quarantine; discard the missing-file change so checkout restores the version */
  const done = await checkoutVersion(root, found.commit, { discard: true });
  return { ok: true, commit: found.commit, isolated: isolated.isolated, item: isolated.item ?? null, skipped: found.skipped, checkout: done };
}

/** Put a quarantined film document back (for manual review or when a false positive was reported). */
export async function restoreQuarantined(root, name) {
  const items = await readQuarantine(root);
  const item = items.find((x) => x.name === name);
  if (!item || !/^[A-Za-z0-9._-]+-bobbyfilm\.html$/.test(name)) throw new HttpError(404, 'quarantined file not found');
  await rename(join(root, QUARANTINE_DIR, name), join(root, FILM_FILE));
  await writeAtomic(indexPath(root), `${JSON.stringify({ version: 1, items: items.filter((x) => x.name !== name) }, null, 2)}\n`);
  return { ok: true, restored: name, check: await checkTimeline(root) };
}

/**
 * HTTP route on a project's own origin:
 *   GET  /api/timeline-recovery            → { check, quarantine }
 *   POST /api/timeline-recovery            → { action: 'isolate' | 'recover' | 'restore', name? }
 * @param {any} req @param {any} res @param {string} root @param {string} rest
 */
export async function timelineRecoveryRoute(req, res, root, rest) {
  if (rest !== 'timeline-recovery' && !rest.startsWith('timeline-recovery/')) return false;
  if (rest !== 'timeline-recovery') return false;
  if (req.method === 'GET') return jsonThenTrue(res, 200, { check: await checkTimeline(root), quarantine: await readQuarantine(root) });
  if (req.method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
    const action = String(body.action ?? '');
    if (action === 'isolate') return jsonThenTrue(res, 200, await isolateTimeline(root));
    if (action === 'recover') return jsonThenTrue(res, 200, await recoverTimeline(root));
    if (action === 'restore') return jsonThenTrue(res, 200, await restoreQuarantined(root, String(body.name ?? '')));
    throw new HttpError(422, `unknown action: ${action}`);
  }
  return false;
}
