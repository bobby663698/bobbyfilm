import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '@bobbyfilm/film';
import type { TimelineTrack } from '@bobbyfilm/film/page';
import { canvasSequence } from './canvas-sequence.ts';

const track = (docIndex: number, role: 'audio' | 'video', endMs: number, flags: Partial<TimelineTrack> = {}) =>
  ({ lane: 'doc-' + docIndex, role, docIndex, blocks: [{ endMs }], ...flags } as TimelineTrack);
const a = { path: 'assets/a.png', kind: 'image' as const };
const b = { path: 'assets/b.mp4', kind: 'video' as const, durationMs: 2300 };
const vo = { path: 'assets/voice.mp3', kind: 'audio' as const, durationMs: 4400 };
const film = { tracks: [{ clips: [{ id: 'orig', src: 'old.mp4', time: [0, 2] }] }, { clips: [{ id: 'song', src: 'old.mp3', time: [0, 3] }] }] };

test('a canvas cut appends once beyond existing content, aligning voice and pictures; no caption or locked rows are changed', () => {
  const plan = canvasSequence([b, vo, a], [track(0, 'video', 2000), track(1, 'audio', 3000, { locked: true })]);
  assert.ok('ops' in plan);
  const result = applyOps(structuredClone(film) as never, plan.ops as never);
  assert.deepEqual(result.tracks[1], film.tracks[1]);
  assert.deepEqual(result.tracks[0].clips.map(c => [c.src,c.at]), [['old.mp4',undefined],['assets/b.mp4',3],['assets/a.png',5.3]]);
  assert.equal(result.tracks[2].clips[0].at, 3);
  assert.deepEqual(canvasSequence([a,vo], [track(0, 'video', 2000, { locked: true })]), { error: 'locked' });
  assert.deepEqual(canvasSequence([a,b], [track(0, 'video', 2000, { incomplete: true })]), { error: 'pending' });
  assert.deepEqual(canvasSequence([a,{ ...b, link: { missing: true, to: 'other' } }], []), { error: 'not-clip' });
  assert.deepEqual(canvasSequence([{ ...b, durationMs: undefined },a], []), { error: 'pending' });
});

test('a trailing text track is never the main picture destination, including when the real main track is locked', () => {
  const tail = track(1, 'video', 6000, { text: true });
  const result = canvasSequence([a], [track(0, 'video', 2000), tail]);
  assert.ok('ops' in result);
  assert.deepEqual(result.ops.map(op => op.op === 'insert' && [op.track, op.at]), [[0, 6]]);
  assert.deepEqual(canvasSequence([a], [track(0, 'video', 2000, { locked: true }), tail]), { error: 'locked' });
});

test('hidden pictures and muted movie sound are refused, muted or hidden voice tracks get a separate row', () => {
  assert.deepEqual(canvasSequence([vo, b], [track(0, 'video', 2000, { hidden: true })]), { error: 'hidden' });
  assert.deepEqual(canvasSequence([b], [track(0, 'video', 2000, { muted: true })]), { error: 'muted' });
  for (const flags of [{ hidden: true }, { muted: true }]) {
    const plan = canvasSequence([vo, a], [track(0, 'video', 2000), track(1, 'audio', 3000, flags)]);
    assert.ok('ops' in plan);
    const result = applyOps(structuredClone(film) as never, plan.ops as never);
    assert.deepEqual(result.tracks[1], film.tracks[1]);
    assert.equal(result.tracks[2].clips[0].src, vo.path);
    assert.equal(result.tracks[2].clips[0].at, 3);
  }
});

test('empty films get one new picture and one sound track; each family keeps its order', () => {
  const plan = canvasSequence([vo,b,vo,a], []);
  assert.ok('ops' in plan);
  const result = applyOps({ tracks: [] } as never, plan.ops as never);
  assert.deepEqual(result.tracks.map(t => t.clips.map(c => c.src)), [['assets/b.mp4','assets/a.png'],['assets/voice.mp3','assets/voice.mp3']]);
  assert.equal(result.tracks[1].clips[1].at, 4.4);
});

test('repeated sources keep independent in/out points in shot order and fail as one edit', () => {
  const ranges = [{ start: 1.2, end: 2.2 }, null, { start: 0, end: 0.5 }];
  const plan = canvasSequence([b, vo, b], [], null, ranges);
  assert.ok('ops' in plan);
  const result = applyOps({ tracks: [] } as never, plan.ops as never);
  assert.deepEqual(result.tracks[0].clips.map(c => [c.src, c.time, c.at ?? 0]),
    [[b.path, [1.2, 2.2], 0], [b.path, [0, 0.5], 1]]);
  for (const v of [[], [{ start: -1, end: 1 }], [{ start: 1, end: 3 }], [{ start: NaN, end: 1 }], [{ start: 1, end: 1 }]]) {
    assert.deepEqual(canvasSequence([b], [], null, v), { error: 'not-clip' });
  }
  assert.deepEqual(canvasSequence([a], [], null, [ranges[0]!]), { error: 'not-clip' });
  assert.deepEqual(canvasSequence([{ ...b, durationMs: undefined }], [], null, [ranges[0]!]), { error: 'pending' });
});

test('a word-timed interview has no accumulated gaps at non-frame-aligned boundaries', () => {
  const plan = canvasSequence([b,b,b], [], undefined, [{ start:0,end:.837 },{ start:.837,end:1.651 },{ start:1.651,end:2.3 }]);
  assert.ok('ops' in plan);
  assert.deepEqual(plan.ops.map(op=>op.op==='insert' && op.at), [0,.837,1.651]);
});
