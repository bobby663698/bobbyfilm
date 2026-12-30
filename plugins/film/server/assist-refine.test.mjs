// @ts-check
/** P1-17 regression: four AI refine scopes, preview/confirm/retry/undo, locked tracks and confirmed versions. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { previewRefine, confirmRefine, retryRefine, resolveRefineTargets, validateRefineCandidate, REFINE_SCOPES } from './assist-refine.mjs';
import { applyOps } from './ops.mjs';

const sample = () => ({
  stage: { w: 640, h: 360 },
  tracks: [
    { clips: [
      { id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 5] },
      { id: 'b', src: 'assets/b.mp4', at: 5, time: [0, 5] },
      { id: 'c', src: 'assets/c.mp4', at: 10, time: [0, 5] },
    ] },
    { locked: true, clips: [{ id: 'locked', src: 'assets/locked.mp4', at: 0, time: [0, 15] }] },
  ],
});
const before = () => ({ rev: 'r1', value: sample(), text: '<!doctype html><title>r1</title>' });
const input = { adjust: { brightness: 0.1, contrast: 0.2, hue: 30 } };

test('all four scopes report exact counts and protect locked tracks and confirmed clips', () => {
  assert.deepEqual([...REFINE_SCOPES], ['current-clip', 'single', 'selected', 'batch']);
  const doc = sample();
  assert.deepEqual(resolveRefineTargets(doc, { scope: 'current-clip', atMs: 6200 }).targets.map((c) => c.id), ['b']);
  assert.deepEqual(resolveRefineTargets(doc, { scope: 'single', clipId: 'a' }).targets.map((c) => c.id), ['a']);
  const sel = resolveRefineTargets(doc, { scope: 'selected', clipIds: ['a', 'c', 'locked', 'missing'], protectedClipIds: ['c'] });
  assert.equal(sel.total, 4);
  assert.deepEqual(sel.targets.map((c) => c.id), ['a']);
  assert.deepEqual(sel.skipped.map((s) => s.reason).sort(), ['CONFIRMED_VERSION', 'LOCKED_TRACK']);
  assert.equal(sel.unknown[0].reason, 'CLIP_NOT_FOUND');
  const batch = resolveRefineTargets(doc, { scope: 'batch' });
  assert.deepEqual(batch.targets.map((c) => c.id), ['a', 'b', 'c']);
  assert.deepEqual(batch.skipped.map((s) => s.clipId), ['locked']);
});

test('preview writes nothing, confirm requires count confirmation and stale rev is refused', () => {
  const state = before();
  const original = JSON.stringify(state.value);
  const preview = previewRefine({ projectId: 'p', before: state, body: {
    scope: 'selected', clipIds: ['a', 'c'], capability: 'color.adjust', input,
    protectedClipIds: ['c'], confirmedRev: 'r1',
  } });
  assert.equal(preview.ok, true);
  assert.equal(preview.total, 2);
  assert.equal(preview.affected, 1, 'protected confirmed clip is skipped');
  assert.deepEqual(preview.affectedClipIds, ['a']);
  assert.equal(JSON.stringify(state.value), original, 'preview did not mutate the film');
  assert.equal(preview.candidate.tracks[1].clips[0].id, 'locked');
  assert.equal(JSON.stringify(preview.candidate.tracks[1]), JSON.stringify(state.value.tracks[1]), 'locked track byte-identical');
  assert.equal(JSON.stringify(preview.candidate.tracks[0].clips[1]), JSON.stringify(state.value.tracks[0].clips[1]), 'unselected clip byte-identical');

  assert.equal(confirmRefine({ before: state, body: { plan: preview, confirmCount: 2 } }).code, 'COUNT_MISMATCH');
  assert.equal(confirmRefine({ before: { ...state, rev: 'r2' }, body: { plan: preview, confirmCount: 1 } }).code, 'STALE_REV');
  const ok = confirmRefine({ before: state, body: { plan: preview, confirmCount: 1 } });
  assert.equal(ok.code, 'OK');
  const after = structuredClone(state.value);
  applyOps(after, ok.ops);
  assert.equal(validateRefineCandidate(state.value, after, ['a']).verdict, 'allow');
  assert.notEqual(JSON.stringify(after.tracks[0].clips[0]), JSON.stringify(state.value.tracks[0].clips[0]), 'target clip changed');
});

test('annotation-driven batch preview, per-item failure and retry only failed items', () => {
  const state = before();
  const preview = previewRefine({ projectId: 'p', before: state, body: {
    scope: 'batch',
    annotations: [
      { clipId: 'a', capability: 'color.adjust', input: { adjust: { brightness: 0.1 } } },
      { clipId: 'b', capability: 'eq.dry', input: {} },
      { clipId: 'locked', capability: 'color.adjust', input },
    ],
  } });
  assert.equal(preview.total, 3);
  assert.equal(preview.affected, 1);
  assert.equal(preview.failed[0].clipId, 'b');
  assert.equal(preview.failed[0].reason, 'PREVIEW_ONLY');
  assert.equal(preview.skipped[0].reason, 'LOCKED_TRACK');

  const retry = retryRefine({ projectId: 'p', before: state, previous: preview, body: {
    capability: 'color.adjust', input,
  } });
  assert.deepEqual(retry.affectedClipIds, ['b'], 'retry plans only the previously failed clip');
  assert.equal(retry.failed.length, 0);
  assert.equal(retry.verdict.verdict, 'allow');
});
