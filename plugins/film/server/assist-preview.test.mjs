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
    ],
  },
};
const body = { baseRev: 'r17', fps: 30, filmMs: [4000, 8000], clip: { id: 'overlay-01', src: 'assets/detail.mp4', sourceMs: [5000, 7000] } };

test('preview returns an allowed silent overlay, the ops and the candidate without writing', () => {
  const out = previewAssist({ projectId: 'A', before, body });
  assert.equal(out.verdict.verdict, 'allow');
  assert.equal(out.plan.volume, 0);
  assert.equal(out.plan.baseRev, 'r17');
  assert.deepEqual(out.plan.filmMs, [4000, 8000]);
  assert.equal(out.ops.length, 1);
  assert.equal(out.candidate.tracks.length, 4);
  assert.equal(before.doc.tracks.length, 3, 'the film as read is unchanged');
});

test('a range outside 4–6 seconds is refused before any candidate is made', () => {
  assert.throws(() => previewAssist({ projectId: 'A', before, body: { ...body, filmMs: [1000, 3000] } }), (e) => e.code === 'BAD_DURATION');
  assert.throws(() => previewAssist({ projectId: 'A', before, body: { ...body, clip: undefined } }), (e) => e.code === 'INPUT_MISSING');
});
