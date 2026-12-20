// @ts-check
/**
 * P05's HTTP surface, on a project's own origin. Analysis writes only inside the project, uses the local shot
 * detector and the person's corrected transcript, and never needs a model or the network. A job's cancel intent is
 * kept with it; a result that arrives after a cancel is discarded. Search reads the finished index and keeps words
 * and pictures apart, so a line that was said and a shot that was filmed can be compared, not mistaken for each other.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, writeAtomic } from 'bobbyfilm/plugin-server';
import { assetIdentity } from './asset-identity.mjs';
import { createJobStore } from './analysis-jobs.mjs';
import { speechIndex, speechHits } from './speech-index.mjs';
import { shotIndex, shotCacheKey, pictureHits } from './shot-index.mjs';
import { clipTool } from './clip-tools.mjs';

const CACHE = '.bobbyfilm/analysis-cache';
const LABELS = '.bobbyfilm/shot-labels.json';
/** @param {any} res @param {number} status @param {unknown} body */
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); return true; };
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {string} root @param {string} key */
const cacheFile = (root, key) => join(root, CACHE, `${key.replace(/[^a-f0-9]/gi, '').slice(0, 64)}.json`);
/** @param {string} root @param {string} key */
async function readCache(root, key) {
  try { return JSON.parse(await readFile(cacheFile(root, key), 'utf8')); } catch { return null; }
}
/** @param {string} root @param {string} key @param {unknown} value */
async function writeCache(root, key, value) {
  await mkdir(join(root, CACHE), { recursive: true });
  await writeAtomic(cacheFile(root, key), `${JSON.stringify(value, null, 2)}\n`);
}
/** @param {string} root */
async function labelsOf(root) {
  try { return JSON.parse(await readFile(join(root, LABELS), 'utf8')); } catch { return {}; }
}

/** @param {{ detect?: (root: string, body: any) => Promise<any> }} [opts] */
export function createAnalysisRoute({ detect = clipTool } = {}) {
  /** @type {Map<string, ReturnType<typeof createJobStore>>} */
  const roots = new Map();
  /** @param {string} root */
  const store = (root) => {
    if (!roots.has(root)) roots.set(root, createJobStore(root));
    return /** @type {ReturnType<typeof createJobStore>} */ (roots.get(root));
  };

  /** @param {any} req @param {any} res @param {string} root @param {string} rest */
  return async function analysisRoute(req, res, root, rest) {
    const parts = rest.split('/').filter(Boolean).map((/** @type {string} */ p) => { try { return decodeURIComponent(p); } catch { return p; } });
    if (!['analysis', 'shots'].includes(parts[0] ?? '')) return false;
    const jobs = store(root);
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (parts[0] === 'analysis' && parts.length === 1 && req.method === 'POST') {
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body) || typeof body.path !== 'string' || !['speech', 'shots'].includes(String(body.kind))) throw new HttpError(400, 'path and kind: speech or shots');
      const asset = await assetIdentity(root, body.path);
      const kind = String(body.kind);
      const wordsOpts = { language: typeof body.language === 'string' ? body.language : undefined };
      const shotOpts = { most: Number(body.most) || 24, ...(typeof body.itemId === 'string' ? { itemId: body.itemId } : {}) };
      /* the words are read now so a corrected line is part of their key; the picture key needs no words at all */
      const key = kind === 'speech' ? (await speechIndex(root, asset, wordsOpts)).cacheKey : shotCacheKey(asset, shotOpts);
      const cached = await readCache(root, key);
      if (cached) return json(res, 200, { job: { status: 'done', cacheKey: cached.cacheKey }, cached: true, result: cached });

      const job = await jobs.start({ project: 'local', kind, cacheKey: key });
      /* run locally, without a service; the job is cancelled first so a late result can never mark it done */
      void (async () => {
        try {
          if (kind === 'speech') {
            const index = await speechIndex(root, asset, wordsOpts);
            await writeCache(root, key, index);
            await jobs.finish(job.id, index);
          } else {
            const found = await detect(root, { op: 'shots', path: asset.rel, most: shotOpts.most, work: true });
            /* clipTool already ran shot detection: `times` are the detected starts in seconds, and `paths` their
               stills. Passing them through shotTimes again drops every cut except the first. */
            const times = (Array.isArray(found?.times) ? found.times : [])
              .map((/** @type {unknown} */ t) => Number(t)).filter((/** @type {number} */ t) => Number.isFinite(t) && t >= 0)
              .sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
            const index = shotIndex(asset, times, {
              ...shotOpts,
              ...(Array.isArray(found?.paths) ? { stills: found.paths.slice(0, times.length) } : {}),
            });
            await writeCache(root, key, index);
            await jobs.finish(job.id, index);
          }
        } catch (e) { await jobs.fail(job.id, e instanceof Error ? e.message : String(e)); }
      })();
      return json(res, 200, { job: { ...job, status: 'running', cacheKey: key }, cached: false });
    }

    if (parts[0] === 'analysis' && parts.length === 2 && req.method === 'GET') {
      const job = jobs.get(parts[1]);
      if (!job) throw new HttpError(404, 'no such job');
      return json(res, 200, { job, result: job.result ?? null });
    }
    if (parts[0] === 'analysis' && parts.length === 3 && parts[2] === 'cancel' && req.method === 'POST') {
      const job = await jobs.cancel(parts[1]);
      if (!job) throw new HttpError(404, 'no such job');
      return json(res, 200, { job });
    }
    if (parts[0] === 'analysis' && parts.length === 1 && req.method === 'GET') return json(res, 200, { jobs: jobs.list() });

    if (parts[0] === 'shots' && parts.length === 2 && parts[1] === 'search' && req.method === 'GET') {
      const query = url.searchParams.get('query') ?? '';
      const itemId = url.searchParams.get('itemId') ?? undefined;
      const key = url.searchParams.get('cacheKey') ?? '';
      const index = key ? await readCache(root, key) : null;
      if (!index || !Array.isArray(index.shots)) throw new HttpError(404, 'no such shot index');
      const labels = await labelsOf(root);
      const withLabels = index.shots.map((/** @type {any} */ s) => labels[s.id] ? { ...s, manual: labels[s.id], boundaryKind: 'manual', proof: 'human-verified' } : s);
      const wordsKey = url.searchParams.get('wordsKey') ?? '';
      const words = wordsKey ? await readCache(root, wordsKey) : null;
      return json(res, 200, {
        speech: words ? speechHits(words, query) : [],
        picture: pictureHits({ shots: withLabels }, { query, ...(itemId ? { itemId } : {}), includeSampled: url.searchParams.get('sampled') === '1' }),
      });
    }
    if (parts[0] === 'shots' && parts.length === 2 && parts[1] !== 'search' && req.method === 'PATCH') {
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body) || typeof body.manual !== 'string' || !body.manual.trim()) throw new HttpError(400, 'manual: the label');
      const labels = await labelsOf(root);
      labels[parts[1]] = body.manual.trim().slice(0, 300);
      await writeAtomic(join(root, LABELS), `${JSON.stringify(labels, null, 2)}\n`);
      return json(res, 200, { id: parts[1], manual: labels[parts[1]] });
    }
    return false;
  };
}
