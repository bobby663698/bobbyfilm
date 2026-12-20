// @ts-check
/* P05 at the module boundary: identity, word/picture cache keys, scoped search and cancellation. No model, no network. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assetIdentity, relPath, sameAsset } from './asset-identity.mjs';
import { createJobStore } from './analysis-jobs.mjs';
import { speechHits, speechIndex } from './speech-index.mjs';
import { pictureHits, shotIndex } from './shot-index.mjs';
import { writeTranscript } from './transcripts.mjs';

const clip = Buffer.from('a tiny synthetic clip');
const other = Buffer.from('another clip of the same name');

test('A01/A02: identity is content, not name; a reconnected file keeps it, a replaced file does not', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-asset-id-'));
  try {
    await mkdir(join(root, '素材'), { recursive: true });
    const path = join(root, '素材', '特写.mp4');
    await writeFile(path, clip);
    const first = await assetIdentity(root, path);
    assert.equal(first.rel, '素材/特写.mp4');
    assert.equal(relPath(root, path), first.rel);

    const moved = join(root, '重连', '特写.mp4');
    await mkdir(join(root, '重连'), { recursive: true });
    await writeFile(moved, clip);
    assert.ok(sameAsset(first, await assetIdentity(root, moved)), 'same bytes at a new place is the same asset');

    await writeFile(path, other);
    const replaced = await assetIdentity(root, path);
    assert.equal(replaced.rel, first.rel, 'the same name');
    assert.notEqual(replaced.assetId, first.assetId, 'a different asset: no label or shot may be inherited');
    assert.throws(() => relPath(root, join(root, '..', 'outside.mp4')), (e) => e.code === 'OUTSIDE_PROJECT');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('A02: a corrected word rebuilds only the text index; a replaced file rebuilds both', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-index-'));
  try {
    const path = join(root, 'talk.mp4');
    await writeFile(path, clip);
    const asset = await assetIdentity(root, path);
    await writeTranscript(root, 'talk.mp4', { lines: [
      { text: 'Watch the clasp.', startMs: 1000, endMs: 2400, words: [] },
      { text: 'It opens.', startMs: 2500, endMs: 3400, words: [] },
    ], cut: true });
    const words = await speechIndex(root, asset);
    assert.equal(words.source, 'corrected-transcript');
    assert.deepEqual(speechHits(words, 'clasp').map((h) => h.sourceMs), [[1000, 2400]]);
    const picture = shotIndex(asset, [0, 2.4, 4.8]);
    const pictureKey = picture.cacheKey;

    await writeTranscript(root, 'talk.mp4', { lines: [
      { text: 'Watch the buckle.', startMs: 1000, endMs: 2400, words: [] },
      { text: 'It opens.', startMs: 2500, endMs: 3400, words: [] },
    ], cut: true });
    const corrected = await speechIndex(root, asset);
    assert.notEqual(corrected.cacheKey, words.cacheKey, 'the word index was rebuilt');
    assert.equal(shotIndex(asset, [0, 2.4, 4.8]).cacheKey, pictureKey, 'the picture index was reused');
    assert.deepEqual(speechHits(corrected, 'clasp'), [], 'the old word is gone');

    await writeFile(path, other);
    const replaced = await assetIdentity(root, path);
    assert.notEqual((await speechIndex(root, replaced)).cacheKey, corrected.cacheKey);
    assert.notEqual(shotIndex(replaced, [0, 2.4, 4.8]).cacheKey, pictureKey);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('A03: only the confirmed item is a picture hit; evenly sampled stills are not cuts', () => {
  const asset = { assetId: '1:' + 'a'.repeat(64), hash: 'a'.repeat(64) };
  const shots = shotIndex(asset, [0, 2.5, 5, 7.5], { itemId: 'bag-1' });
  assert.equal(shots.sampled, true);
  assert.ok(shots.shots.every((s) => s.boundaryKind === 'sampled'));
  const withAction = shots.shots.map((s, i) => ({ ...s, action: i === 2 ? 'open-clasp' : 'hold-clasp' }));
  const other = { ...shots.shots[0], id: 'other:0', assetId: '1:' + 'b'.repeat(64), itemId: 'bag-2', action: 'open-clasp', boundaryKind: 'detected' };

  const scoped = pictureHits({ shots: [...withAction, other] }, { query: 'clasp', itemId: 'bag-1' });
  assert.deepEqual(scoped, [], 'a sampled still is not a cut, and another bag is not this bag');
  const manual = { ...withAction[2], id: 'manual-1', boundaryKind: 'manual', proof: 'human-verified' };
  const confirmed = pictureHits({ shots: [...withAction, manual, other], excluded: [withAction[1].id] }, { query: 'clasp', itemId: 'bag-1' });
  assert.deepEqual(confirmed.map((s) => s.id), ['manual-1'], 'only the hand-confirmed evidence of this item');
  const sampled = pictureHits({ shots: [...withAction, other] }, { query: 'clasp', itemId: 'bag-1', includeSampled: true });
  assert.equal(sampled.length, 4, 'samples can still be looked at when asked for');
});

test('A05: a cancel wins over a late result, and a restart does not replay a half-done job', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-jobs-'));
  try {
    const store = createJobStore(root, { now: () => 1000 });
    const job = await store.start({ project: 'A', kind: 'shots', cacheKey: 'k1' });
    await store.progress(job.id, 0.5);
    assert.equal((await store.cancel(job.id)).status, 'cancelled');
    assert.equal((await store.finish(job.id, { shots: [1] })).status, 'cancelled', 'a late result does not revive it');
    assert.equal((await store.get(job.id)).result, undefined);

    const half = await store.start({ project: 'A', kind: 'speech', cacheKey: 'k2' });
    await store.progress(half.id, 0.4);
    const again = createJobStore(root, { now: () => 2000 });
    await again.ready();
    const back = again.get(half.id);
    assert.equal(back.status, 'cancelled');
    assert.equal(back.reason, 'interrupted');
    assert.equal(again.list().length, 2, 'both jobs are still accounted for');
    const saved = JSON.parse(await readFile(join(root, '.bobbyfilm', 'analysis-jobs.json'), 'utf8'));
    assert.equal(saved[job.id].cancelIntent, true, 'the cancel intent survives with the job');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
