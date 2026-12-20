// @ts-check
/**
 * Background analysis jobs, kept with the project so a restart can say what finished, what was cancelled and what is
 * still to be verified. A cancellation wins over a late result: a job that was cancelled is never marked done by a
 * worker that comes back afterwards, and a half-finished job found on restart is left to be run again on request.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeAtomic } from 'bobbyfilm/plugin-server';

export const JOBS_FILE = '.bobbyfilm/analysis-jobs.json';
const STATES = new Set(['pending', 'running', 'done', 'cancelled', 'failed']);

/** @param {unknown} raw @returns {Record<string, any>} */
export function parseJobs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  /** @type {Record<string, any>} */
  const out = {};
  for (const [id, job] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    if (!job || typeof job !== 'object' || Array.isArray(job)) continue;
    const j = /** @type {Record<string, unknown>} */ (job);
    if (!STATES.has(String(j.status))) continue;
    out[id] = {
      id,
      project: typeof j.project === 'string' ? j.project : '',
      kind: typeof j.kind === 'string' ? j.kind : '',
      status: j.status,
      ...(j.cancelIntent === true ? { cancelIntent: true } : {}),
      ...(typeof j.cacheKey === 'string' ? { cacheKey: j.cacheKey } : {}),
      ...(typeof j.progress === 'number' && Number.isFinite(j.progress) ? { progress: Math.max(0, Math.min(1, j.progress)) } : {}),
      ...(typeof j.at === 'number' && Number.isFinite(j.at) ? { at: j.at } : {}),
      ...(typeof j.reason === 'string' ? { reason: j.reason.slice(0, 300) } : {}),
      ...(j.result !== undefined ? { result: j.result } : {}),
    };
  }
  return out;
}

/**
 * @param {string} root @param {{ now?: () => number }} [opts]
 */
export function createJobStore(root, { now = Date.now } = {}) {
  const file = join(root, JOBS_FILE);
  /** @type {Record<string, any>} */
  let jobs = {};
  const flush = async () => { await mkdir(dirname(file), { recursive: true }); await writeAtomic(file, `${JSON.stringify(jobs, null, 2)}\n`); };

  return {
    /** Read what was kept; a job that was still running is now unverified, never done. */
    async ready() {
      try { jobs = parseJobs(JSON.parse(await readFile(file, 'utf8'))); } catch { jobs = {}; }
      let changed = false;
      for (const job of Object.values(jobs)) {
        if (job.status === 'running') { job.status = 'cancelled'; job.reason = 'interrupted'; changed = true; }
      }
      if (changed) await flush();
      return this.list();
    },
    /** @param {string} [project] */
    list(project) { return Object.values(jobs).filter((j) => !project || j.project === project).map((j) => ({ ...j })); },
    /** @param {string} id */
    get(id) { return jobs[id] ? { ...jobs[id] } : null; },
    /**
     * @param {{ project: string, kind: string, id?: string, cacheKey?: string }} input
     */
    async start(input) {
      if (typeof input.project !== 'string' || !input.project || typeof input.kind !== 'string' || !input.kind) throw Object.assign(new Error('project and kind'), { code: 'INPUT_MISSING' });
      const id = input.id || `${input.kind}-${now()}-${Math.random().toString(36).slice(2, 8)}`;
      jobs[id] = { id, project: input.project, kind: input.kind, status: 'running', progress: 0, at: now(), ...(input.cacheKey ? { cacheKey: input.cacheKey } : {}) };
      await flush();
      return { ...jobs[id] };
    },
    /** @param {string} id @param {number} progress */
    async progress(id, progress) {
      const job = jobs[id];
      if (!job || job.status !== 'running' || job.cancelIntent) return job ? { ...job } : null;
      job.progress = Math.max(0, Math.min(1, Number(progress) || 0));
      await flush();
      return { ...job };
    },
    /** A cancel intent is recorded first and wins over any result arriving later. @param {string} id */
    async cancel(id) {
      const job = jobs[id];
      if (!job) return null;
      job.cancelIntent = true;
      if (job.status === 'running' || job.status === 'pending') { job.status = 'cancelled'; job.reason = 'cancelled'; }
      delete job.result;
      await flush();
      return { ...job };
    },
    /**
     * @param {string} id @param {unknown} result
     */
    async finish(id, result) {
      const job = jobs[id];
      if (!job || job.cancelIntent || job.status === 'cancelled') return job ? { ...job } : null;
      job.status = 'done'; job.progress = 1; job.result = result;
      await flush();
      return { ...job };
    },
    /** @param {string} id @param {string} reason */
    async fail(id, reason) {
      const job = jobs[id];
      if (!job || job.cancelIntent || job.status === 'cancelled') return job ? { ...job } : null;
      job.status = 'failed'; job.reason = String(reason).slice(0, 300);
      await flush();
      return { ...job };
    },
  };
}
