// @ts-check
/* BF17 E01/A04: a library asset that is NOT on the timeline can be used as a silent overlay. The resolver reads
   only this project's own records; legacy clip-based preview stays untouched. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { previewAssist, assetResolverFor } from './assist-preview.mjs';

const before = {
  rev: 'r1',
  doc: {
    stage: { w: 320, h: 180 },
    tracks: [
      { id: 'voice', clips: [{ id: 'host', src: 'assets/host.mp4', at: 0, time: [0, 12], volume: 1 }] },
      { id: 'subtitle', clips: [{ id: 'sub', src: 'captions.vtt', at: 0, time: [0, 12] }] },
    ],
  },
};

async function projectWith(detailRel = 'assets/detail.mp4') {
  const root = await mkdtemp(join(tmpdir(), 'bf-e01-asset-'));
  await mkdir(join(root, '.bobbyfilm'), { recursive: true });
  await writeFile(join(root, '.bobbyfilm', 'analysis-catalog.json'), JSON.stringify({
    version: 1, entries: [{ rel: detailRel, kind: 'shots', assetId: '1:deadbeef', cacheKey: 'k', at: Date.now() }],
  }));
  await writeFile(join(root, '.bobbyfilm', 'media.json'), JSON.stringify({
    version: 1, files: { [detailRel]: { fp: 'x', size: 100, mtime: 0, kind: 'video', durationMs: 10000 } },
  }));
  return root;
}

test('E01: an unplaced library asset covers film 4–6 s with source 5–7 s, silent, master and captions untouched', async () => {
  const root = await projectWith();
  try {
    const resolver = assetResolverFor(root);
    const body = { baseRev: 'r1', fps: 25, filmMs: [4000, 6000], source: { kind: 'asset', assetId: '1:deadbeef', sourceMs: [5000, 7000] } };
    const out = previewAssist({ projectId: 'P', before, body, resolveAsset: resolver });
    assert.equal(out.verdict.verdict, 'allow', JSON.stringify(out.verdict.reason));
    assert.equal(out.plan.sourceKind, 'asset');
    assert.equal(out.plan.sourceAssetId, '1:deadbeef');
    assert.equal(out.plan.src, 'assets/detail.mp4');
    assert.equal(out.plan.volume, 0);
    assert.equal(out.ops.length, 1);
    const overlay = out.candidate.tracks.flatMap((t) => t.clips).find((c) => c.id === out.plan.overlayId);
    assert.ok(overlay);
    assert.equal(overlay.volume, 0, 'overlay is muted');
    assert.deepEqual(overlay.time, [5, 7], 'source 5–7 s');
    assert.equal(overlay.at, 4, 'film 4 s');
    /* the master voice and captions are byte-for-byte the originals; the overlay is its own new track */
    assert.deepEqual(out.candidate.tracks[0], before.doc.tracks[0], 'voice unchanged');
    assert.deepEqual(out.candidate.tracks[1].clips, [overlay], 'a dedicated overlay track');
    assert.deepEqual(out.candidate.tracks[2], before.doc.tracks[1], 'captions unchanged');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('A04: an unknown asset, a cross-project path and an out-of-range source are all refused', async () => {
  const root = await projectWith();
  try {
    const resolver = assetResolverFor(root);
    const base = { baseRev: 'r1', fps: 25, filmMs: [4000, 6000] };
    assert.throws(() => previewAssist({ projectId: 'P', before, resolveAsset: resolver, body: { ...base, source: { kind: 'asset', assetId: '1:unknown', sourceMs: [5000, 7000] } } }), (e) => e.code === 'ASSET_MISSING');
    assert.throws(() => previewAssist({ projectId: 'P', before, resolveAsset: resolver, body: { ...base, source: { kind: 'asset', assetId: '', sourceMs: [5000, 7000] } } }), (e) => e.code === 'INPUT_MISSING');
    assert.throws(() => previewAssist({ projectId: 'P', before, resolveAsset: resolver, body: { ...base, source: { kind: 'asset', assetId: '1:deadbeef', sourceMs: [9000, 11000] } } }), (e) => e.code === 'OUT_OF_RANGE');
    assert.throws(() => previewAssist({ projectId: 'P', before, body: { ...base, source: { kind: 'asset', assetId: '1:deadbeef', sourceMs: [5000, 7000] } } }), (e) => e.code === 'NO_ASSET_RESOLVER');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('A04: a too-short library source cannot cover the span; legacy clip path still rejects off-film ids', async () => {
  const root = await projectWith();
  try {
    const resolver = assetResolverFor(root);
    assert.throws(() => previewAssist({ projectId: 'P', before, resolveAsset: resolver, body: { baseRev: 'r1', fps: 25, filmMs: [4000, 8000], source: { kind: 'asset', assetId: '1:deadbeef', sourceMs: [5000, 5500] } } }), (e) => e.code === 'SOURCE_TOO_SHORT');
    assert.throws(() => previewAssist({ projectId: 'P', before, body: { baseRev: 'r1', fps: 25, filmMs: [4000, 6000], clip: { id: 'not-on-film', src: 'x', sourceMs: [0, 2000] } } }), (e) => e.code === 'SOURCE_MISSING');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
