// @ts-check
/**
 * P05's HTTP surface, on a project's own origin. Analysis writes only inside the project, uses the local shot
 * detector and the person's corrected transcript, and never needs a model or the network. A job's cancel intent is
 * kept with it; a result that arrives after a cancel is discarded and never reaches the cache. Each completed
 * index is registered so a project-wide search works without the user supplying an internal cache key.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError, writeAtomic } from 'bobbyfilm/plugin-server';
import { assetIdentity } from './asset-identity.mjs';
import { createJobStore } from './analysis-jobs.mjs';
import { speechIndex } from './speech-index.mjs';
import { shotIndex, shotCacheKey } from './shot-index.mjs';
import { clipTool } from './clip-tools.mjs';
import { readable } from './files.mjs';
import { detectSpeech } from '../../../../plugins/film/server/voice-detect.mjs';
import { detectScenes, detectBeats } from '../../../../plugins/film/server/shot-detect.mjs';
import { planClipEffects } from '../../../../plugins/film/server/clip-effects.mjs';
import { autoColor } from '../../../../plugins/film/server/auto-color.mjs';
import { bindItem, projectSearch, registerIndex, catalogOf, CATALOG, LABELS } from './project-search.mjs';
import { checkQuality, readFrames } from './quality-check.mjs';
import { groupDuplicates, duplicateFindings, attachHashes } from './duplicate-check.mjs';
import { pushLatency, markFirstSearchable, summarize, readMetrics, writeMetrics } from './perf-metrics.mjs';

const CACHE = '.bobbyfilm/analysis-cache';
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

/**
 * @param {{ detect?: (root: string, body: any) => Promise<any>,
 *          quality?: (file: string, opts: any) => Promise<any>,
 *          frames?: (file: string, opts: any) => Promise<any[]> }} [opts]
 */
export function createAnalysisRoute({ detect = clipTool, quality = checkQuality, frames = readFrames } = {}) {
  /** @type {Map<string, ReturnType<typeof createJobStore>>} */
  const roots = new Map();
  /**
   * One store per project, restored exactly once. Concurrent requests during startup share the same ready()
   * instead of each resetting the in-memory job list to empty.
   * @param {string} root
   */
  const store = (root) => {
    if (!roots.has(root)) {
      const created = createJobStore(root);
      roots.set(root, created);
      /* ready() is async; keep a promise so the first requests all await the same restoration */
      Object.defineProperty(created, 'readyPromise', { value: created.ready(), configurable: true });
    }
    const s = /** @type {ReturnType<typeof createJobStore> & { readyPromise?: Promise<unknown> }} */ (roots.get(root));
    return s.readyPromise ? s.readyPromise.then(() => s) : Promise.resolve(s);
  };

  /** @param {any} req @param {any} res @param {string} root @param {string} rest */
  return async function analysisRoute(req, res, root, rest) {
    const parts = rest.split('/').filter(Boolean).map((/** @type {string} */ p) => { try { return decodeURIComponent(p); } catch { return p; } });
    if (!['analysis', 'shots', 'quality', 'duplicates', 'analyze'].includes(parts[0] ?? '')) return false;
    /* real FFmpeg analysis (10/11): speech intervals + ducking keys, scene cuts with flash discrimination,
       and beat suggestions. A failed probe returns the real reason; nothing is invented. */
    if (parts[0] === 'analyze' && parts.length === 1 && req.method === 'POST') {
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
      const op = String(body.op ?? '');
      if (op === 'effects') return json(res, 200, planClipEffects(body));
      if (op === 'color') return json(res, 200, autoColor(body));
      if (typeof body.path !== 'string') throw new HttpError(400, 'path: the clip');
      const src = readable(root, body.path);
      const out = op === 'speech' ? detectSpeech(src, { noise: typeof body.noise === 'string' ? body.noise : undefined, duration: Number(body.duration) || undefined })
        : op === 'scenes' ? detectScenes(src, { threshold: Number(body.threshold) || undefined, flashGap: Number(body.flashGap) || undefined })
        : op === 'beats' ? detectBeats(src, { minGap: Number(body.minGap) || undefined })
        : null;
      if (!out) throw new HttpError(400, 'op: speech, scenes, beats, effects or color');
      if (!out.ok) throw new HttpError(422, out.reason);
      return json(res, 200, out);
    }
    const jobs = await store(root);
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
      const kind = /** @type {'speech' | 'shots'} */ (String(body.kind));
      const wordsOpts = { language: typeof body.language === 'string' ? body.language : undefined };
      const itemId = typeof body.itemId === 'string' ? body.itemId : undefined;
      const shotOpts = { most: Number(body.most) || 24 };
      /* words are read now so a corrected line is part of their key; the picture key needs no words, no item */
      const key = kind === 'speech' ? (await speechIndex(root, asset, wordsOpts)).cacheKey : shotCacheKey(asset, shotOpts);
      const cached = await readCache(root, key);
      if (cached) return json(res, 200, { job: { status: 'done', cacheKey: cached.cacheKey }, cached: true, result: cached });

      const job = await jobs.start({ project: 'local', kind, cacheKey: key });
      /* Run locally. The result is staged first; only a job still valid at commit time may write the cache or
         register for project search. A cancel that arrives during decoding therefore cannot leave a usable hit. */
      void (async () => {
        try {
          let index;
          if (kind === 'speech') {
            index = await speechIndex(root, asset, wordsOpts);
          } else {
            const found = await detect(root, { op: 'shots', path: asset.rel, most: shotOpts.most, work: true });
            /* clipTool already ran shot detection: `times` are the detected starts in seconds, `paths` their
               stills. Re-running shotTimes here would drop every cut except the first. */
            const times = (Array.isArray(found?.times) ? found.times : [])
              .map((/** @type {unknown} */ t) => Number(t)).filter((/** @type {number} */ t) => Number.isFinite(t) && t >= 0)
              .sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
            /* the detector states whether the times are cuts; do not guess from equal spacing */
            index = shotIndex(asset, times, {
              ...shotOpts,
              detected: found?.detected === true || found?.sampled === false,
              ...(Array.isArray(found?.paths) ? { stills: found.paths.slice(0, times.length) } : {}),
            });
          }
          /* stage the result under this run's id first; only a still-valid job may promote it to the cache */
          await writeCache(root, `staged-${job.id}`, index);
          const committed = await jobs.finish(job.id, index);
          if (!committed || committed.status !== 'done' || committed.cancelIntent) return;
          await writeCache(root, key, index);
          await registerIndex(root, { rel: asset.rel, kind, assetId: asset.assetId, cacheKey: key });
          /* performance: first-searchable time and indexed count (content-free, local only). */
          await writeMetrics(root, markFirstSearchable(await readMetrics(root), { at: Date.now(), count: 1 })).catch(() => {});
          if (kind === 'shots' && itemId) {
            const startMs = Math.round(Number(body.atMs) || 0);
            const endMs = Number.isFinite(Number(body.endMs)) ? Math.round(Number(body.endMs)) : startMs + 1000;
            await bindItem(root, { assetId: asset.assetId, sourceMs: [startMs, endMs], itemId });
          }
        } catch (e) { await jobs.fail(job.id, e instanceof Error ? e.message : String(e)); }
      })();
      return json(res, 200, { job: { ...job, status: 'running', cacheKey: key }, cached: false });
    }

    if (parts[0] === 'analysis' && parts.length === 2 && parts[1] === 'metrics' && req.method === 'GET') {
      return json(res, 200, summarize(await readMetrics(root)));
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
      const t0 = Date.now();
      const q = {
        query: url.searchParams.get('query') ?? '',
        ...(url.searchParams.get('itemId') ? { itemId: url.searchParams.get('itemId') ?? undefined } : {}),
        ...(url.searchParams.get('scope') ? { scope: url.searchParams.get('scope') ?? undefined } : {}),
        ...(url.searchParams.get('cacheKey') ? { cacheKey: url.searchParams.get('cacheKey') ?? undefined } : {}),
        ...(url.searchParams.get('wordsKey') ? { wordsKey: url.searchParams.get('wordsKey') ?? undefined } : {}),
        offset: Number(url.searchParams.get('offset')) || 0,
        limit: Number(url.searchParams.get('limit')) || 50,
        includeSampled: url.searchParams.get('sampled') === '1',
      };
      const answer = await projectSearch(root, q);
      /* performance: record this search's latency; failures never break the search itself. */
      await writeMetrics(root, pushLatency(await readMetrics(root), Date.now() - t0)).catch(() => {});
      return json(res, 200, answer);
    }

    if (parts[0] === 'shots' && parts.length === 2 && parts[1] !== 'search' && req.method === 'PATCH') {
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
      const id = parts[1];
      const labels = await labelsOf(root);
      /* content labels, item confirmation and boundary source are three separate facts */
      if (typeof body.manual === 'string' && body.manual.trim()) labels[id] = { ...(isRecord(labels[id]) ? labels[id] : {}), manual: body.manual.trim().slice(0, 300) };
      if (body.itemId && typeof body.itemId === 'string') {
        /* A03: the shot id is "assetId:index", not "assetId:startMs". Bind the shot's real sampled interval
           from the index; a shortcut must never invent a fixed 1 s span from the index number. */
        const assetId = id.split(':').slice(0, -1).join(':');
        const entry = (await catalogOf(root)).entries.find((/** @type {any} */ e) => e.kind === 'shots' && e.assetId === assetId);
        const index = entry ? await readCache(root, /** @type {string} */ (entry.cacheKey)) : null;
        const shot = (index?.shots ?? []).find((/** @type {any} */ s) => s.id === id);
        const span = Array.isArray(shot?.sourceMs) && shot.sourceMs.length >= 2
          ? [Math.round(Number(shot.sourceMs[0]) || 0), Math.round(Number(shot.sourceMs[1]) || 0)]
          : null;
        if (!span || span[1] <= span[0]) throw new HttpError(400, 'the labelled shot has no usable source interval; confirm an explicit range instead', { code: 'no-interval' });
        await bindItem(root, { assetId, sourceMs: /** @type {[number, number]} */ (span), itemId: /** @type {string} */ (body.itemId) });
      }
      if (!Object.keys(labels).length) return json(res, 200, { id, manual: '' });
      await writeAtomic(join(root, LABELS), `${JSON.stringify(labels, null, 2)}\n`);
      return json(res, 200, { id, manual: isRecord(labels[id]) ? labels[id].manual : labels[id] });
    }
    if (parts[0] === 'shots' && parts.length === 2 && parts[1] !== 'search' && req.method === 'POST') {
      /* explicit item confirmation of an interval: { assetId, sourceMs:[a,b], itemId } */
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body) || typeof body.assetId !== 'string' || !Array.isArray(body.sourceMs) || typeof body.itemId !== 'string') throw new HttpError(400, 'assetId, sourceMs and itemId');
      const bound = await bindItem(root, { assetId: body.assetId, sourceMs: body.sourceMs.map((/** @type {unknown} */ n) => Number(n) || 0), itemId: body.itemId });
      return json(res, 200, bound);
    }

    /* P05 质量判断（任务书 3.2）：本地抽代表帧算模糊/过曝/抖动，纯提示，不进搜索索引、不置位人工结论。 */
    if (parts[0] === 'quality' && parts.length === 1 && req.method === 'POST') {
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body)) throw new HttpError(400, 'quality: { path? , times? }');
      const times = Array.isArray(body.times) && body.times.length ? body.times.map((/** @type {unknown} */ t) => Number(t) || 0) : [0, 1, 2];
      /* With no path, scan the assets already registered in this project's catalog. */
      let paths = typeof body.path === 'string' ? [body.path] : null;
      if (!paths) {
        const cat = await catalogOf(root);
        paths = [...new Set(cat.entries.map((/** @type {any} */ e) => e.rel).filter((/** @type {unknown} */ r) => typeof r === 'string'))].slice(0, 20);
      }
      const results = [];
      for (const p of paths) {
        try {
          const asset = await assetIdentity(root, p);
          const result = await quality(join(root, asset.rel), { hash: asset.hash, times });
          results.push({ assetId: asset.assetId, rel: asset.rel, ...result });
        } catch { /* a missing or unreadable file is skipped, not guessed */ }
      }
      const findings = results.flatMap((r) => (Array.isArray(r.findings) ? r.findings : []));
      return json(res, 200, { checked: results.length > 0, assets: results.length, findings, results, qualityRule: results[0]?.findings?.[0]?.ruleVersion ?? null });
    }

    /* P05 重复素材与重录（任务书 3.2）：对工程内一组素材归组，只推荐不自动删。 */
    if (parts[0] === 'duplicates' && parts.length === 1 && req.method === 'POST') {
      let body;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch { throw new HttpError(400, 'a JSON body'); }
      if (!isRecord(body)) throw new HttpError(400, 'duplicates: { assets?, lines? }');
      /* With no explicit list, scan every asset registered in this project's catalog (the analyse step did that). */
      const cat = await catalogOf(root);
      let entries = Array.isArray(body.assets) ? body.assets : null;
      if (!entries) {
        entries = [...new Set(cat.entries.map((/** @type {any} */ e) => e.rel).filter((/** @type {unknown} */ r) => typeof r === 'string'))].map((rel) => ({ path: rel }));
      }
      /* The button sends {}: feed the real cached transcripts and one representative gray frame per asset so
         "similar picture" and "same line re-recorded" are actually computed, not silently zero (DS14). */
      const cachedLines = [];
      for (const entry of cat.entries.filter((/** @type {any} */ e) => e.kind === 'speech')) {
        const index = await readCache(root, String(entry.cacheKey ?? ''));
        if (index && Array.isArray(index.lines)) {
          for (const line of index.lines) cachedLines.push({ assetId: entry.assetId, ...line });
        }
      }
      const lines = [...cachedLines, ...(Array.isArray(body.lines) ? body.lines : [])];
      const assets = [];
      let missingFrames = 0;
      for (const entry of entries) {
        if (!isRecord(entry) || typeof entry.path !== 'string') continue;
        try {
          const asset = await assetIdentity(root, entry.path);
          const frame = entry.gray ? { gray: new Uint8Array(/** @type {ArrayLike<number>} */ (entry.gray)), w: Number(entry.w) || 0, h: Number(entry.h) || 0 }
            : (await frames(join(root, asset.rel), { times: [0] }).catch(() => []))[0] ?? null;
          if (!frame) missingFrames += 1;
          assets.push({ assetId: asset.assetId, hash: asset.hash, rel: asset.rel, ...(frame ? { gray: frame.gray, w: frame.w, h: frame.h } : {}) });
        } catch { /* a missing file is skipped, not guessed */ }
      }
      const withHashes = attachHashes(assets);
      const groups = groupDuplicates({ assets: withHashes, lines, threshold: Number(body.threshold) || 8 });
      const withLines = new Set(lines.map((l) => String(l?.assetId ?? '')));
      return json(res, 200, {
        groups, findings: duplicateFindings(groups, { hash: 'project' }),
        checked: assets.length,
        missing: { frames: missingFrames, transcript: assets.filter((a) => !withLines.has(a.assetId)).length },
      });
    }
    return false;
  };
}
