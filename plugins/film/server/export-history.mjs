/** Recent finished exports on this computer. Receipts belong to the Editor profile and are never copied with a project. */
import { screeningTimeline, screeningVersion } from './screening.mjs';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { editorHomeDir } from 'bobbyfilm/kernel/locations';
import { writeAtomic } from 'bobbyfilm/kernel/server/atomic';

/** @typedef {import('./exports.mjs').ExportJob} ExportJob */
const recordName = /^\d{13}-[a-f0-9]{12}\.json$/;
const recentLimit = 100;
const ended = new Set(['done', 'failed', 'cancelled']);

/** @param {string} home @param {string} project @param {string} root */
function directory(home, project, root) {
  const key = createHash('sha256').update(JSON.stringify([project, root])).digest('hex');
  return join(home, 'export-history', key);
}

/** @param {string} folder */
async function names(folder) {
  return (await readdir(folder)).filter((name) => recordName.test(name)).sort().reverse();
}

/** A unique file per job also preserves concurrent receipts written from a second Editor.
 * @param {string} root @param {ExportJob} job @param {string} [home] */
export async function rememberExport(root, job, home = editorHomeDir()) {
  if (!ended.has(job.status) || job.finishedAt == null) return;
  const filename = job.finishedAt + '-' + job.id + '.json';
  if (!recordName.test(filename)) return;
  const folder = directory(home, job.project, root);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  // Per-frame and per-asset diagnostics are already in the diagnostic log.
  const { mediaStats, draftPictures, ...receipt } = job;
  const binding = job.status === 'done' && job.kind === 'video' ? {
    screeningVersion: await screeningVersion(job),
    screeningTimeline: await screeningTimeline(root).catch(() => null),
  } : {};
  await writeAtomic(join(folder, filename), JSON.stringify({ ...receipt, ...binding }), { mode: 0o600 });
  const older = (await names(folder)).slice(recentLimit);
  await Promise.all(older.map((name) => rm(join(folder, name), { force: true })));
}

/** @param {string} project @param {string} root @param {string} [home] @returns {Promise<ExportJob[]>} */
export async function recentExports(project, root, home = editorHomeDir()) {
  const folder = directory(home, project, root);
  const files = await names(folder).catch(() => []);
  const jobs = await Promise.all(files.slice(0, recentLimit).map(async (filename) => {
    try {
      const record = JSON.parse(await readFile(join(folder, filename), 'utf8'));
      if (!record || typeof record !== 'object' || typeof record.label !== 'string' ||
          !Number.isSafeInteger(record.at) || !Number.isSafeInteger(record.finishedAt) || filename !== record.finishedAt + '-' + record.id + '.json' || record.project !== project ||
          !ended.has(record.status) || !record.ask || record.kind !== record.ask.kind ||
          !Array.isArray(record.outputs) || !record.outputs.every((/** @type {unknown} */ p) => typeof p === 'string' && isAbsolute(p))) return null;
      return /** @type {ExportJob} */ (record);
    } catch { return null; }
  }));
  return jobs.filter((job) => job !== null);
}

/** @typedef {ExportJob & {previousSession?:boolean,screeningVersion?:string,screeningTimeline?:string}} ReviewJob */

/** Keep recovery read-only. A receipt is never requeued or treated as an active export.
 * @param {string} project @param {string} root @param {ExportJob[]} live @param {string} [home]
 * @returns {Promise<ReviewJob[]>} */
export async function exportsForReview(project, root, live, home) {
  const receipts = /** @type {ReviewJob[]} */ (await recentExports(project, root, home));
  const inMemory = new Set(live.map(job => job.id));
  const bindings = new Map(receipts.map(job => [job.id, job]));
  const current = live.map(job => {
    const saved = bindings.get(job.id);
    return saved && saved.at === job.at && saved.outputs[0] === job.outputs[0]
      ? {...job, screeningTimeline:saved.screeningTimeline, screeningVersion:saved.screeningVersion} : job;
  });
  const cold = await Promise.all(receipts.map(async job => {
    if (inMemory.has(job.id) || job.kind !== 'video' || job.status !== 'done' || !job.screeningVersion ||
        await screeningVersion(job) !== job.screeningVersion) return null;
    return {...job,previousSession:true};
  }));
  return [...current,...cold.filter(job => job !== null)];
}

/** Historical media must present the original file version. A path from the client or project is never accepted.
 * @param {string} project @param {string} root @param {ExportJob[]} live @param {string} id
 * @param {string|null} version @param {string} [home] */
export async function reviewFile(project, root, live, id, version, home) {
  const active = live.find(job => job.id === id && job.project === project);
  if (active) {
    if (version !== null && (!version || await screeningVersion(active) !== version)) return null;
    return active.outputs[0] || null;
  }
  if (!version || !/^[a-f0-9]{64}$/.test(version)) return null;
  const history = /** @type {ReviewJob[]} */ (await recentExports(project, root, home));
  const job = history.find(job => job.id === id && job.kind === 'video' && job.status === 'done');
  if (!job || job.screeningVersion !== version || await screeningVersion(job) !== version) return null;
  return job.outputs[0] || null;
}

const pending = new Set(/** @type {Promise<void>[]} */ ([]));
/** @param {string} root @param {ExportJob} job */
export function recordFinished(root, job) {
  if (!ended.has(job.status)) return;
  const task = rememberExport(root,job).catch(() => { console.warn('Could not save export history for',job.id); });
  pending.add(task);
  void task.then(() => pending.delete(task));
}
export async function flushExportHistory() { await Promise.all([...pending]); }
