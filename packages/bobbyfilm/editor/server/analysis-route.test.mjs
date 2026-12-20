// @ts-check
/* The P05 routes on a project of their own: jobs, indexes and scoped search. No ffmpeg, no model, no network. */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAnalysisRoute } from './analysis-route.mjs';
import { writeTranscript } from './transcripts.mjs';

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
const settle = () => new Promise((r) => setTimeout(r, 30));

test('analysis jobs, corrected words and hand-confirmed picture evidence work through the project routes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-analysis-route-'));
  try {
    const route = createAnalysisRoute({ detect: async () => ({ times: [0, 2.5, 5, 7.5], duration: 10 }) });
    await writeFile(join(root, 'talk.mp4'), Buffer.from('a synthetic clip'));
    await writeTranscript(root, 'talk.mp4', { lines: [
      { text: 'Watch the clasp.', startMs: 1000, endMs: 2400, words: [] },
    ], cut: true });

    const words = await call(route, root, 'POST', 'analysis', { path: 'talk.mp4', kind: 'speech' });
    assert.equal(words.status, 200);
    assert.equal(words.body.cached, false);
    await settle();
    const wordsJob = await call(route, root, 'GET', `analysis/${words.body.job.id}`);
    assert.equal(wordsJob.body.job.status, 'done');
    const wordsKey = wordsJob.body.result.cacheKey;

    const shots = await call(route, root, 'POST', 'analysis', { path: 'talk.mp4', kind: 'shots', most: 24, itemId: 'bag-1' });
    await settle();
    const shotsJob = await call(route, root, 'GET', `analysis/${shots.body.job.id}`);
    assert.equal(shotsJob.body.job.status, 'done');
    const shotsKey = shotsJob.body.result.cacheKey;

    const again = await call(route, root, 'POST', 'analysis', { path: 'talk.mp4', kind: 'speech' });
    assert.equal(again.body.cached, true, 'a second analysis reuses the index');

    const plain = await call(route, root, 'GET', `shots/search?query=clasp&cacheKey=${encodeURIComponent(shotsKey)}&wordsKey=${encodeURIComponent(wordsKey)}`);
    assert.equal(plain.body.speech.length, 1, 'the line was said');
    assert.deepEqual(plain.body.picture, [], 'evenly sampled stills are not cut evidence');

    const id = shotsJob.body.result.shots[2].id;
    await call(route, root, 'PATCH', `shots/${encodeURIComponent(id)}`, { manual: 'open-clasp on bag-1' });
    const found = await call(route, root, 'GET', `shots/search?query=clasp&itemId=bag-1&cacheKey=${encodeURIComponent(shotsKey)}&wordsKey=${encodeURIComponent(wordsKey)}`);
    assert.deepEqual(found.body.picture.map((s) => s.id), [id], 'a hand-confirmed shot of this item is a hit');
    assert.equal(found.body.picture[0].proof, 'human-verified');

    const cancelled = await call(route, root, 'POST', 'analysis', { path: 'talk.mp4', kind: 'shots', most: 12 });
    const stopped = await call(route, root, 'POST', `analysis/${cancelled.body.job.id}/cancel`);
    assert.equal(stopped.body.job.status, 'cancelled');
    await settle();
    const after = await call(route, root, 'GET', `analysis/${cancelled.body.job.id}`);
    assert.equal(after.body.job.status, 'cancelled', 'the result did not revive it');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
