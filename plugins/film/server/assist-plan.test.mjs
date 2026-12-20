// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from './ops.mjs';
import { prepareTask, validateCandidate, commitOnce, opsFor } from './assist-plan.mjs';

const before = {
  stage: { w: 1080, h: 1920 },
  tracks: [
    { id: 'locked-end', locked: true, clips: [{ id: 'title', src: 'assets/title.mp4', at: 9, time: [0, 1] }] },
    { id: 'voice', clips: [{ id: 'host', src: 'assets/host.mp4', time: [0, 10], volume: 1 }] },
    { id: 'subtitle', clips: [{ id: 'sub', src: 'subs/cue.html', time: [0, 10] }] },
    { id: 'detail', clips: [{ id: 'existing-detail', src: 'assets/detail.mp4', at: 12, time: [5, 7] }] },
  ],
};
const planInput = {
  projectId: 'A', timelineId: 'main', baseRev: 'r17', fps: 30,
  filmMs: [4000, 6000], clip: { id: 'existing-detail', src: 'assets/detail.mp4', sourceMs: [5000, 7000] },
};

test('prepareTask snaps to frames, allows a 2 s span at second 4–6, and refuses invalid ranges', () => {
  const plan = prepareTask(planInput);
  assert.deepEqual(plan.filmMs, [4000, 6000]);
  assert.equal(plan.sourceClipId, 'existing-detail');
  assert.notEqual(plan.overlayId, plan.sourceClipId, 'the overlay has its own id');
  assert.equal(plan.volume, 0);
  assert.equal(plan.state, 'preview');
  assert.throws(() => prepareTask({ ...planInput, filmMs: [1, 300] }), (e) => e.code === 'BAD_SPAN');
  /* a two-second span in the film at second 4–6 is legal (the old BAD_DURATION bug) */
  assert.deepEqual(prepareTask({ ...planInput, filmMs: [4000, 6000] }).filmMs, [4000, 6000]);
  /* a four-second gap cannot be covered by a two-second detail */
  assert.throws(() => prepareTask({ ...planInput, filmMs: [4000, 8000] }), (e) => e.code === 'SOURCE_TOO_SHORT');
  assert.throws(() => prepareTask({ ...planInput, filmMs: [6000, 4000] }), (e) => e.code === 'BAD_RANGE');
  /* a 29.97 fps project lands on its own frame grid */
  const p = prepareTask({ ...planInput, fps: 29.97, filmMs: [4000, 6000] });
  assert.ok(Math.abs(p.filmMs[0] / (1000 / 29.97) - Math.round(p.filmMs[0] / (1000 / 29.97))) < 1e-6);
});

test('the approved candidate is allowed; five out-of-scope edits are rejected', () => {
  const plan = prepareTask(planInput);
  const ops = opsFor(plan);
  const approved = applyOps(structuredClone(before), structuredClone(ops));
  assert.equal(validateCandidate(plan, before, approved).verdict, 'allow');

  const withVolume = (v) => applyOps(structuredClone(before), structuredClone([{ ...ops[0], clip: { ...ops[0].clip, volume: v } }]));
  assert.equal(validateCandidate(plan, before, withVolume(0.4)).reason.code, 'DETAIL_AUDIBLE');
  const otherItem = applyOps(structuredClone(before), structuredClone([{ ...ops[0], clip: { ...ops[0].clip, src: 'assets/other.mp4' } }]));
  assert.equal(validateCandidate(plan, before, otherItem).reason.code, 'OTHER_ITEM');
  const moved = applyOps(structuredClone(before), structuredClone([{ ...ops[0], at: 4.5 }]));
  assert.equal(validateCandidate(plan, before, moved).reason.code, 'TIME_MOVED');
  const muted = applyOps(structuredClone(before), structuredClone([...ops, { op: 'track', track: 2, field: 'muted', value: true }]));
  assert.equal(validateCandidate(plan, before, muted).reason.code, 'HOST_MUTED');
  const locked = applyOps(structuredClone(before), structuredClone([...ops, { op: 'set', clip: 'title', field: 'at', value: 8 }]));
  assert.ok(['LOCKED_TRACK_CHANGED', 'OTHER_CLIP_CHANGED'].includes(validateCandidate(plan, before, locked).reason.code));
  const reused = applyOps(structuredClone(before), structuredClone([{ ...ops[0], clip: { ...ops[0].clip, id: 'host' } }]));
  assert.ok(['CLIP_ID_REUSED', 'OVERLAY_MISSING'].includes(validateCandidate(plan, before, reused).reason.code));
});

test('preview does not change the film; commit writes once and a stale revision writes nothing', () => {
  const plan = prepareTask(planInput);
  const preview = applyOps(structuredClone(before), structuredClone(opsFor(plan)));
  assert.equal(validateCandidate(plan, before, preview).verdict, 'allow');
  assert.equal(JSON.stringify(before.tracks[1].clips.length), '1', 'the original film has no new clip');
  const stale = commitOnce(plan, 'r99', { rev: 'r99' });
  assert.equal(stale.code, 'STALE_REV');
  assert.equal(stale.ops.length, 0);
  const ok = commitOnce(plan, plan.baseRev, { rev: 'r18', appliedAt: 1234 });
  assert.equal(ok.code, 'OK');
  assert.equal(ok.ops.length, 1);
  assert.equal(ok.receipt.planId, plan.planId);
  assert.equal(ok.receipt.rev, 'r18');
});
