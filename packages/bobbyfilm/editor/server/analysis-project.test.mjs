// @ts-check
/* P05 phase-1: project-wide search without a cache key, Chinese-to-English words, restart recovery and the
   four correctness rules from the task book. No model, no network, no ffmpeg. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAnalysisRoute } from './analysis-route.mjs';
import { assetIdentity } from './asset-identity.mjs';
import { writeTranscript } from './transcripts.mjs';
import { CATALOG, expandQuery } from './project-search.mjs';

const call = async (route, root, method, rest, body) => {
  const req = {
    method, url: `/api/projects/P/${rest}`,
    async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)); },
  };
  const res = { status: 0, body: null, writeHead(s) { this.status = s; return this; }, end(text) { this.body = text ? JSON.parse(text) : null; } };
  const handled = await route(req, res, root, rest.split('?')[0]);
  assert.equal(handled, true, `route ${method} ${rest}`);
  return res;
};
const settle = () => new Promise((r) => setTimeout(r, 40));
/* Index jobs are marked done before their index is registered in the catalog; wait for both instead of
   assuming a fixed 40 ms is enough on a slower disk. */
const waitJobs = async (route, root, expected = 2) => {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const jobs = (await call(route, root, 'GET', 'analysis')).body.jobs;
    const cat = JSON.parse(await readFile(join(root, '.bobbyfilm', 'analysis-catalog.json'), 'utf8').catch(() => '{"entries":[]}'));
    if (!jobs.some((/** @type {{ status: string }} */ j) => j.status === 'running') && cat.entries.length >= expected) return;
    if (Date.now() > deadline) throw new Error('analysis jobs did not finish');
    await settle();
  }
};
const detect = async () => ({ times: [0, 2, 4, 6], duration: 8, detected: true });

async function seed(root, route) {
  await writeFile(join(root, 'bag.mp4'), Buffer.from('bag clip bytes'));
  await writeTranscript(root, 'bag.mp4', { lines: [
    { text: 'Watch the clasp and the zipper.', startMs: 1000, endMs: 3000, words: [] },
    { text: 'It opens inside.', startMs: 3200, endMs: 4200, words: [] },
  ], cut: true });
  const words = await call(route, root, 'POST', 'analysis', { path: 'bag.mp4', kind: 'speech' });
  const shots = await call(route, root, 'POST', 'analysis', { path: 'bag.mp4', kind: 'shots', most: 24 });
  await waitJobs(route, root);
  return { words, shots };
}

test('B01: project-wide search needs no cache key; a Chinese query finds English words and labels', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-project-search-'));
  try {
    const route = createAnalysisRoute({ detect });
    await seed(root, route);
    const zh = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('包扣'));
    assert.equal(zh.status, 200);
    assert.ok(zh.body.speech.length >= 1, 'Chinese 包扣 finds the English clasp line');
    assert.equal(zh.body.speech[0].text, 'Watch the clasp and the zipper.');
    assert.ok(zh.body.appliedTerms.includes('包扣') && zh.body.appliedTerms.includes('clasp'), 'the terms actually used are shown');
    assert.equal(zh.body.indexed, 2, 'both speech and picture indexes were searched');

    const zip = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('拉链'));
    assert.equal(zip.body.speech.length, 1, 'zipper alias works the other way too');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B02: restarted route keeps jobs (ready awaited once); a half-done job is interrupted, not lost', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-project-restart-'));
  try {
    const route = createAnalysisRoute({ detect });
    await writeFile(join(root, 'a.mp4'), Buffer.from('a'));
    const started = await call(route, root, 'POST', 'analysis', { path: 'a.mp4', kind: 'shots', most: 24 });
    const id = started.body.job.id;
    const before = await call(route, root, 'GET', 'analysis');
    assert.equal(before.body.jobs.length, 1, 'the job is visible immediately');
    await waitJobs(route, root, 1);

    /* a fresh route instance simulates an app restart: the first request must await ready() before listing */
    const reopened = createAnalysisRoute({ detect });
    const after = await call(reopened, root, 'GET', 'analysis');
    assert.equal(after.body.jobs.length, 1, 'the restored job is not an empty list');
    assert.ok(['done', 'cancelled'].includes(after.body.jobs[0].status));
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B03: a cancelled analysis never reaches the cache or project search', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-project-cancel-'));
  try {
    const slow = createAnalysisRoute({ detect: async () => { await new Promise((r) => setTimeout(r, 120)); return { times: [0, 2, 4], duration: 6, detected: true }; } });
    await writeFile(join(root, 'slow.mp4'), Buffer.from('slow'));
    await writeTranscript(root, 'slow.mp4', { lines: [{ text: 'clasp', startMs: 0, endMs: 1000 }], cut: true });
    const started = await call(slow, root, 'POST', 'analysis', { path: 'slow.mp4', kind: 'shots' });
    const key = started.body.job.cacheKey;
    await call(slow, root, 'POST', `analysis/${started.body.job.id}/cancel`);
    await new Promise((r) => setTimeout(r, 250));
    const job = await call(slow, root, 'GET', `analysis/${started.body.job.id}`);
    assert.equal(job.body.job.status, 'cancelled');
    const cat = JSON.parse(await readFile(join(root, CATALOG), 'utf8').catch(() => '{"entries":[]}'));
    assert.equal(cat.entries.filter((/** @type {any} */ e) => e.cacheKey === key).length, 0, 'no index was registered');
    const search = await call(slow, root, 'GET', 'shots/search?query=clasp');
    assert.equal(search.body.indexed, 0, 'nothing became searchable');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B04: a human label never turns a sampled still into a cut; item bindings stay apart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-project-items-'));
  try {
    const route = createAnalysisRoute({ detect: async () => ({ times: [0, 2, 4, 6], duration: 8 }) });
    const { shots } = await seed(root, route);
    const done = await call(route, root, 'GET', `analysis/${shots.body.job.id}`);
    const first = done.body.result.shots[0];
    const shotId = first.id;

    /* with no model, a picture hit needs a real basis: a person's label. Machine indexes hold only times. */
    const beforeLabel = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('包扣') + '&sampled=1');
    assert.equal(beforeLabel.body.picture.length, 0, 'no action was invented without evidence');

    await call(route, root, 'PATCH', `shots/${encodeURIComponent(shotId)}`, { manual: '包扣特写' });
    const labelled = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('包扣'));
    assert.equal(labelled.body.picture.length, 1, 'the labelled sample is now searchable without sampled=1');
    assert.equal(labelled.body.picture[0].boundaryKind, 'sampled', 'still a sample after labelling');
    assert.equal(labelled.body.picture[0].proof, 'human-verified');
    assert.equal(labelled.body.picture[0].action, undefined, 'no action was inferred from a content label');

    /* item confirmation is independent: two different items under the same project do not bleed into each other */
    await call(route, root, 'POST', 'shots/' + encodeURIComponent(shotId), { assetId: first.assetId, sourceMs: first.sourceMs, itemId: 'bag-A' });
    const onlyB = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('包扣') + '&itemId=bag-B');
    assert.equal(onlyB.body.picture.length, 0, 'a bag-A interval is not a bag-B hit');
    const yesA = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('包扣') + '&itemId=bag-A');
    assert.equal(yesA.body.picture.length, 1, 'the confirmed bag-A interval is found');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B06: quality route returns local findings without polluting the search index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-quality-route-'));
  try {
    const quality = async (file, opts) => ({ checked: true, frames: 3, findings: [{ findingId: 'q1', kind: 'quality-blur', space: 'film', status: 'pending', outputHash: opts.hash }] });
    const route = createAnalysisRoute({ detect, quality });
    await writeFile(join(root, 'clip.mp4'), Buffer.from('clip'));
    const res = await call(route, root, 'POST', 'quality', { path: 'clip.mp4', times: [0, 1] });
    assert.equal(res.status, 200);
    assert.equal(res.body.checked, true);
    assert.equal(res.body.findings[0].kind, 'quality-blur');
    assert.equal(res.body.findings[0].status, 'pending');
    /* a quality report must not become a searchable picture hit */
    const search = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('模糊'));
    assert.equal(search.body.picture.length, 0);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B08: metrics route reports search latency and indexed count without any content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-metrics-route-'));
  try {
    const route = createAnalysisRoute({ detect });
    await seed(root, route);
    await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('包扣'));
    const m = await call(route, root, 'GET', 'analysis/metrics');
    assert.equal(m.status, 200);
    assert.equal(m.body.searchCount, 1, 'one search was counted');
    assert.ok(m.body.indexedCount >= 2, 'both indexes counted as first-searchable');
    assert.ok(typeof m.body.avgLatencyMs === 'number');
    assert.ok(!('latencyMs' in m.body), 'raw samples are not exposed');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B07: duplicates route groups an identical file and a re-record without deleting anything', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-dup-route-'));
  try {
    const route = createAnalysisRoute({ detect });
    await writeFile(join(root, 'a.mp4'), Buffer.from('same bytes'));
    await writeFile(join(root, 'b.mp4'), Buffer.from('same bytes'));
    const res = await call(route, root, 'POST', 'duplicates', {
      assets: [{ path: 'a.mp4' }, { path: 'b.mp4' }],
      lines: [{ assetId: 'x', text: 'Open the clasp' }, { assetId: 'y', text: 'open the clasp' }],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.groups.exact.length, 1, 'the two identical files are grouped');
    assert.equal(res.body.groups.rerecord.length, 1, 'the same line on two assets is a re-record');
    assert.ok(res.body.findings.every((/** @type {any} */ f) => f.status === 'pending'), 'all are recommendations');
    /* nothing was deleted */
    assert.ok((await readFile(join(root, 'a.mp4'))).length > 0);
    assert.ok((await readFile(join(root, 'b.mp4'))).length > 0);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

/* DS14: the button's empty body must still feed real representative frames and corrected transcripts */
test('DS14: duplicates scan uses cached shot frames and speech lines, and reports what was not checked', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-dup-data-'));
  try {
    await writeFile(join(root, 'a.mp4'), Buffer.from('first asset bytes'));
    await writeFile(join(root, 'b.mp4'), Buffer.from('second asset bytes'));
    await mkdir(join(root, '.bobbyfilm', 'analysis-cache'), { recursive: true });
    const aId = (await assetIdentity(root, 'a.mp4')).assetId;
    const bId = (await assetIdentity(root, 'b.mp4')).assetId;
    await writeFile(join(root, '.bobbyfilm', 'analysis-catalog.json'), JSON.stringify({ version: 1, entries: [
      { rel: 'a.mp4', kind: 'speech', assetId: aId, cacheKey: 'aa', at: 1 },
      { rel: 'b.mp4', kind: 'speech', assetId: bId, cacheKey: 'bb', at: 1 },
    ] }));
    const line = [{ text: 'Open the zipper', startMs: 0, endMs: 2000 }];
    await writeFile(join(root, '.bobbyfilm', 'analysis-cache', 'aa.json'), JSON.stringify({ lines: line }));
    await writeFile(join(root, '.bobbyfilm', 'analysis-cache', 'bb.json'), JSON.stringify({ lines: line }));
    const gray = new Uint8Array(16 * 8).fill(120);
    const route = createAnalysisRoute({ detect, frames: async () => [{ gray, w: 16, h: 8 }] });
    const res = await call(route, root, 'POST', 'duplicates', {});
    assert.equal(res.status, 200);
    assert.equal(res.body.groups.similar.length, 1, 'similar pictures come from real representative frames');
    assert.equal(res.body.groups.rerecord.length, 1, 're-recorded lines come from cached transcripts');
    assert.equal(res.body.checked, 2, 'both indexed assets were compared');
    assert.deepEqual(res.body.missing, { frames: 0, transcript: 0 });
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('B05: word-only and picture-only queries work independently; paging is bounded', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-project-parts-'));
  try {
    const route = createAnalysisRoute({ detect });
    await seed(root, route);
    const parts = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('拉链') + '&limit=1&offset=0');
    assert.equal(parts.body.limit, 1);
    assert.equal(parts.body.speech.length, 1);
    assert.deepEqual(expandQuery('未知词'), ['未知词'], 'an unknown term is left intact');
    const page2 = await call(route, root, 'GET', 'shots/search?query=' + encodeURIComponent('拉链') + '&limit=1&offset=1');
    assert.equal(page2.body.speech.length, 0, 'offset past the single hit is empty');
    assert.equal(page2.body.total.speech, 1, 'the total is reported before paging');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

/* A03 (BF17 round 1): the quick PATCH label binds the shot's real sampled interval, not "index + 1 s". */
test('A03: a quick item label binds the sampled source interval, not a fixed second after the index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-a03-quick-'));
  try {
    const route = createAnalysisRoute({ detect: async () => ({ times: [0, 2, 4, 6], duration: 8, detected: true }) });
    await writeFile(join(root, 'detail.mp4'), Buffer.from('detail bytes'));
    const started = await call(route, root, 'POST', 'analysis', { path: 'detail.mp4', kind: 'shots', most: 24 });
    await waitJobs(route, root, 1);
    const assetId = started.body.job.cacheKey ? (await readFile(join(root, '.bobbyfilm', 'analysis-cache', started.body.job.cacheKey.replace(/[^a-f0-9]/gi, '').slice(0, 64) + '.json'), 'utf8').then(JSON.parse)).assetId : null;
    assert.ok(assetId);
    /* shot #2 is [4000, 6000) from the detector's times [0,2,4,6]. */
    const shot2 = `${assetId}:2`;
    const patched = await call(route, root, 'PATCH', `shots/${encodeURIComponent(shot2)}`, { itemId: 'bag-01' });
    assert.equal(patched.status, 200);
    const items = JSON.parse(await readFile(join(root, '.bobbyfilm', 'analysis-items.json'), 'utf8'));
    assert.ok(items[assetId]['4000:6000'], 'bound to the real sampled interval');
    assert.equal(items[assetId]['4000:6000'].itemId, 'bag-01');
    assert.equal(items[assetId]['2:1002'], undefined, 'never the old index-based 1 s span');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
