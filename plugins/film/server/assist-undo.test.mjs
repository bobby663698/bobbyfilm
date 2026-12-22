// @ts-check
/* BF17 E02: after a broll overlay is committed, a later caption edit survives undoing ONLY the overlay. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from '../lib/film-core.mjs';
import { prepareTask, opsFor, validateCandidate, commitOnce } from './assist-plan.mjs';

const before = {
  rev: 'r3',
  doc: {
    stage: { w: 320, h: 180 },
    tracks: [
      { id: 'voice', clips: [{ id: 'host', src: 'assets/host.mp4', at: 0, time: [0, 12], volume: 1 }] },
      { id: 'subtitle', clips: [{ id: 'sub', src: 'captions.vtt', at: 0, time: [0, 12], text: 'original' }] },
    ],
  },
};

test('E02: compare flips the same playhead between the original and the candidate without writing', () => {
  const plan = prepareTask({ projectId: 'P', baseRev: 'r3', fps: 25, filmMs: [4000, 6000], clip: { id: 'host', src: 'assets/detail.mp4', sourceMs: [5000, 7000] } });
  const candidate = applyOps(structuredClone(before.doc), opsFor(plan));
  assert.equal(validateCandidate(plan, before.doc, candidate).verdict, 'allow');
  /* view=original shows the untouched film; view=candidate shows the overlay at the same 4–6 s */
  const original = before.doc.tracks.flatMap((t) => t.clips).find((c) => c.id === 'host');
  const placed = candidate.tracks.flatMap((t) => t.clips).find((c) => c.id === plan.overlayId);
  assert.equal(original.at, 0);
  assert.equal(placed.at, 4, 'the candidate overlay sits at film 4 s');
  assert.equal(before.doc.tracks.length, 2, 'the original film was never written');
});

test('E02: undo the overlay alone keeps a later caption edit; a stale commit writes nothing', () => {
  const plan = prepareTask({ projectId: 'P', baseRev: 'r3', fps: 25, filmMs: [4000, 6000], clip: { id: 'host', src: 'assets/detail.mp4', sourceMs: [5000, 7000] } });
  const committed = commitOnce(plan, 'r3', { rev: 'r3' });
  assert.equal(committed.code, 'OK');
  const afterOverlay = applyOps(structuredClone(before.doc), committed.ops);

  /* the person then edits the caption text and saves as r4 */
  const afterCaption = applyOps(afterOverlay, [{
    op: 'fields', clip: 'sub', fields: { text: 'hand-edited' },
  }]);
  assert.equal(afterCaption.tracks.flatMap((t) => t.clips).find((c) => c.id === 'sub').text, 'hand-edited');

  /* undo only the overlay by its own id: the caption edit stays, the master voice is untouched */
  const undone = applyOps(afterCaption, [{ op: 'remove', clip: plan.overlayId }]);
  assert.equal(undone.tracks.flatMap((t) => t.clips).some((c) => c.id === plan.overlayId), false, 'overlay removed');
  assert.equal(undone.tracks.flatMap((t) => t.clips).find((c) => c.id === 'sub').text, 'hand-edited', 'caption edit survived');
  assert.deepEqual(undone.tracks.flatMap((t) => t.clips).find((c) => c.id === 'host'), before.doc.tracks[0].clips[0], 'master voice unchanged');

  /* a plan built on r3 cannot be committed once the film is at r4 */
  assert.equal(commitOnce(plan, 'r4', { rev: 'r3' }).code, 'STALE_REV');
});
