// @ts-check
/**
 * Cache cleanup scope (第 4 批 15): before deleting anything, list exactly what can be rebuilt and how much space it
 * frees. Only files under `.bobbyfilm/cache` are candidates; original footage, project files, subtitles, valid
 * finished films and history still inside the 30-day recovery window are explicitly excluded. Deleted version records
 * stay recoverable for 30 days, then drop out of the list.
 */
import { readdir, rm, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { TOOL_DIR } from './projects.mjs';

export const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @typedef {{ at?: number, [key: string]: any }} DeletedVersionRecord */
/** @typedef {{ path: string, bytes: number, reason: string }} CacheCandidate */
/** @typedef {{ path: string, reason: string }} ExcludedPath */

/** @param {Map<string, DeletedVersionRecord>} records @param {{ now?: number, keepDays?: number }} [opts] */
export function pruneDeletedVersions(records, { now = Date.now(), keepDays = KEEP_DAYS } = {}) {
  const kept = new Map();
  const removed = [];
  for (const [id, entry] of records) {
    if (typeof entry?.at === 'number' && Number.isFinite(entry.at) && now - entry.at > keepDays * DAY_MS) removed.push(id);
    else kept.set(id, entry);
  }
  return { kept, removed };
}

/** Whether a project-relative path is inside `.bobbyfilm/cache`. */
export const inCache = (/** @type {string} */ rel) => {
  const parts = String(rel).split(/[\\/]/);
  return parts[0] === TOOL_DIR && parts[1] === 'cache' && parts.length > 2;
};

/** @param {string} dir @param {string} root @param {CacheCandidate[]} out @param {ExcludedPath[]} excluded */
async function walk(dir, root, out, excluded) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const rel = relative(root, full).split(sep).join('/');
    if (entry.isDirectory()) {
      await walk(full, root, out, excluded);
      continue;
    }
    if (!entry.isFile()) { excluded.push({ path: rel, reason: 'not-a-file' }); continue; }
    const st = await stat(full).catch(() => null);
    if (!st) continue;
    if (inCache(rel)) out.push({ path: rel, bytes: st.size, reason: 'rebuildable-cache' });
    else excluded.push({ path: rel, reason: 'protected' });
  }
}

/**
 * List the cleanup scope of a project. `candidates` are rebuildable cache files only; `excluded` names protected
 * folders/files so the person can see what will not be touched.
 */
/** @param {string} root @param {{ now?: number, keepDays?: number, deleted?: Map<string, DeletedVersionRecord> }} [opts] */
export async function cleanupScope(root, { now = Date.now(), keepDays = KEEP_DAYS, deleted = new Map() } = {}) {
  /** @type {CacheCandidate[]} */
  const candidates = [];
  /** @type {ExcludedPath[]} */
  const excluded = [];
  await walk(root, root, candidates, excluded);
  const { removed } = pruneDeletedVersions(deleted, { now, keepDays });
  const historyDir = join(root, TOOL_DIR, 'history');
  return {
    candidates,
    total: candidates.reduce((sum, c) => sum + c.bytes, 0),
    excluded,
    protected: ['01_原始素材', '02_剪辑工程', '03_字幕文件', '05_最终成片', '06_审核记录', `${TOOL_DIR}/history`, `${TOOL_DIR}/reviews.json`, `${TOOL_DIR}/screening.json`],
    deletedVersions: { kept: deleted.size - removed.length, expired: removed.length, keepDays },
  };
}

/** @param {string} root @param {unknown} paths */
export async function cleanCache(root, paths) {
  let freed = 0;
  const removed = [];
  for (const rel of Array.isArray(paths) ? paths : []) {
    if (typeof rel !== 'string' || !inCache(rel)) continue;
    const full = join(root, rel);
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) continue;
    await rm(full, { force: true });
    freed += st.size;
    removed.push(rel);
  }
  return { ok: true, removed, freed };
}
