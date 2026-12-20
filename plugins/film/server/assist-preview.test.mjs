// @ts-check
/* The route's own work, without HTTP: a candidate is prepared and checked on a copy; the film is not touched. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewAssist } from './assist-preview.mjs';

const before = {
  rev: 'r17',
  doc: {
    stage: { w: 1080, h: 1920 },
    tracks: [
      { id: 'locked-end', locked: true, clips: [{ id: 'title', src: 'assets/title.mp4', at: 9, time: [0, 1] }] },
      { id: 'voice', clips: [{ id: 'host', src: 'assets/host.mp4', time: [0, 10], volume: 1 }] },
      { id: 'subtitle', clips: [{ id: 'sub', src: 'subs/cue.html', time: [0, 10] }] },
      { id: 'detail', clips: [{ id: 'existing-detail', src: 'assets/detail.mp4', at: 12, time: [5, 7] }] },
    ],
  },
};
const body = { baseRev: 'r17', fps: 30, filmMs: [4000, 6000], clip: { id: 'existing-detail', src: 'assets/detail.mp4', sourceMs: [5000, 7000] } };

test('preview returns an allowed silent overlay, the ops and the candidate without writing', () => {
  const out = previewAssist({ projectId: 'A', before, body });
  assert.equal(out.verdict.verdict, 'allow');
  assert.equal(out.plan.volume, 0);
  assert.equal(out.plan.baseRev, 'r17');
  assert.deepEqual(out.plan.filmMs, [4000, 6000]);
  assert.equal(out.plan.sourceClipId, 'existing-detail');
  assert.notEqual(out.plan.overlayId, 'existing-detail');
  assert.equal(out.ops.length, 1);
  assert.equal(out.ops[0].clip.id, out.plan.overlayId, 'the overlay does not reuse the source id');
  assert.equal(out.candidate.tracks.length, 5);
  assert.equal(before.doc.tracks.length, 4, 'the film as read is unchanged');
});

test('a picked detail shorter than the covered span is refused before any candidate is made', () => {
  assert.throws(() => previewAssist({ projectId: 'A', before, body: { ...body, filmMs: [4000, 8000] } }), (e) => e.code === 'SOURCE_TOO_SHORT');
  assert.throws(() => previewAssist({ projectId: 'A', before, body: { ...body, clip: undefined } }), (e) => e.code === 'INPUT_MISSING');
  assert.throws(() => previewAssist({ projectId: 'A', before, body: { ...body, clip: { ...body.clip, id: 'not-in-film' } } }), (e) => e.code === 'SOURCE_MISSING');
});

test('a span below half a second is refused', () => {
  assert.throws(() => previewAssist({ projectId: 'A', before, body: { ...body, filmMs: [4000, 4200] } }), (e) => e.code === 'BAD_SPAN');
});
