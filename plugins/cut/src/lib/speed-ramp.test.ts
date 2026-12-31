import test from 'node:test';
import assert from 'node:assert/strict';
import { clipEnd, type EditClip, type EditModel, type Op } from '@bobbyfilm/film/page';
import { SPEED_CURVE_SHAPES, planSpeedRampOps, type SpeedCurveShape } from './speed-ramp.ts';

const near = (a: number, b: number, eps = 0.002) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

const clip = (over: Partial<EditClip> = {}): EditClip => ({
  id: 'c1', startMs: 1000, endMs: 7000, inMs: 2000, speed: 1, sourceMs: 6000, ...over,
});
const model = (clips: EditClip[], locked = false): EditModel => [
  { index: 0, role: 'video', locked, clips },
];

test('six shapes produce one undo step of splits and speeds inside 0.1–10', () => {
  for (const shape of SPEED_CURVE_SHAPES as readonly SpeedCurveShape[]) {
    const plan = planSpeedRampOps(model([clip(), clip({ id: 'next', startMs: 7000, endMs: 9000, inMs: 0, speed: 1, sourceMs: 2000 })]), 'c1', {
      from: 0.5, to: 2, shape, fps: 30,
    });
    assert.equal(plan.ok, true, shape);
    if (!plan.ok) continue;
    const splits = plan.ops.filter((o): o is Extract<Op, { op: 'split' }> & { left: Record<string, unknown> } => o.op === 'split' && 'left' in o);
    assert.equal(splits.length, plan.segments.length - 1, shape);
    const props = plan.ops.filter((o): o is Extract<Op, { op: 'props' }> => o.op === 'props');
    assert.equal(props.length, 1, shape);
    const speeds = [
      ...splits.flatMap((s) => [s.left.speed, s.right.speed]),
      ...props[0]!.edits.filter((e) => e.prop === 'speed').map((e) => e.value),
    ];
    assert.equal(speeds.length, plan.segments.length * 2 - 1, shape);
    for (const v of speeds) if (typeof v === 'number') assert.ok(v >= 0.1 - 1e-4 && v <= 10 + 1e-4, `${shape} ${v}`);
    // split boundaries are contiguous on the film clock
    const moves = plan.ops.filter((o): o is Extract<Op, { op: 'move' }> => o.op === 'move');
    const rippled = Math.abs(plan.durationMs - 6000) > 0.5;
    assert.equal(moves.length, rippled ? 1 : 0, shape);
    const starts = splits.map(split => Number(split.right.at));
    assert.equal(starts.length, plan.segments.length - 1);
    assert.ok(splits.every(s => s.frameCut === 30));
    near(starts[0]!, 1 + plan.segments[0]!.end, 0.001);
    for (let i = 1; i < splits.length; i++) near(starts[i]! - starts[i - 1]!, plan.segments[i]!.end - plan.segments[i - 1]!.end, 0.001);
    // the piece times cover the source without gaps
    near((splits[0]!.left.time as number[])[0], 2, 0.001);
    near((splits.at(-1)!.right.time as number[])[1], 8, 0.001);
    for (let i = 1; i < splits.length; i++) near((splits[i]!.left.time as number[])[0], (splits[i - 1]!.right.time as number[])[0], 0.001);
    // following clip ripples by the exact length change (when the ramp changes the length)
    if (rippled) near(moves.at(-1)!.at, (7000 + (plan.durationMs - 6000)) / 1000, 0.001);
  }
});

test('subtitles, keyframes, audio and cut points stay on one clock across repeated ramps', () => {
  const first = planSpeedRampOps(model([clip()]), 'c1', { from: 0.5, to: 2, shape: 'easeInOut', fps: 30 });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const cue = first.mapCue({ start: 2, end: 3 });
  const keys = first.mapKeyframes([{ t: 1, v: 0 }, { t: 4, v: 1 }]);
  const audio = first.mapAudio({ start: 2, end: 3 });
  const cut = first.cutPointAt(4);
  near(cue.start, audio.start, 1e-9);
  near(cue.end, audio.end, 1e-9);
  near(cue.start, cut, 1e-9);
  near(keys[0]!.t, first.mapCue({ start: 1, end: 1 }).start, 1e-9);
  assert.ok(keys[0]!.t < keys[1]!.t && keys[1]!.t <= first.curve.duration + 1e-6);
  // applying a second ramp to the result's equivalent speed keeps the same source span
  const second = planSpeedRampOps(model([clip({ endMs: 1000 + first.durationMs, speed: first.equivalentSpeed })]), 'c1', {
    from: 2, to: 0.5, shape: 'S', fps: 30, ripple: false,
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  near(second.curve.srcIn, 2, 1e-6);
  near(second.curve.srcOut, 8, 1e-6);
  near(second.curve.sourceAt(second.curve.duration), 8, 1e-6);
  assert.equal(second.ops.filter((o) => o.op === 'split' && 'right' in o && typeof o.right.at === 'number').length, second.segments.length - 1);
  assert.equal(second.ops.filter((o) => o.op === 'move').length, 0);
});

test('locked tracks and out-of-range speeds are refused without touching the film', () => {
  assert.equal(planSpeedRampOps(model([clip()], true), 'c1', { from: 1, to: 2, shape: 'linear' }).ok, false);
  assert.equal(planSpeedRampOps(model([clip()]), 'missing', { from: 1, to: 2, shape: 'linear' }).ok, false);
  const bad = planSpeedRampOps(model([clip()]), 'c1', { from: 0.05, to: 2, shape: 'linear' });
  assert.deepEqual(bad, { ok: false, reason: 'SPEED_OUT_OF_RANGE' });
});

// Play the written trims on the exporter's half-open clock, rather than testing only the ideal curve.
test('every output frame belongs to exactly one piece, including a trimmed source and fractional rates', () => {
  for (const fps of [30, 30000 / 1001, 24000 / 1001]) for (const to of [1.6, 1.7]) {
    for (const shape of SPEED_CURVE_SHAPES as readonly SpeedCurveShape[]) for (const offset of [0, 1000, 1273]) {
      const start = offset / 1000;
      const source = offset ? 8.213 : 0;
      const first = clip({ startMs: offset, endMs: offset + 1200, inMs: source * 1000, sourceMs: 12000 });
      const next = clip({ id: 'next', startMs: first.endMs, endMs: first.endMs + 1000 });
      const plan = planSpeedRampOps(model([first, next]), 'c1', { from: 0.8, to, shape, fps });
      assert.ok(plan.ok);
      const moves = new Map(plan.ops.flatMap((op) => op.op === 'move' ? [[op.clip, op.at] as const] : []));
      const pieces: { at: number; end: number; from: number; to: number }[] = [];
      let at = start;
      const push = (fields: Record<string, unknown>, rate?: number) => {
        const [from, until] = fields.time as [number, number];
        const speed = Number(fields.speed ?? 1);
        const attrs = rate ? { 'data-bobbyfilm-frame-cut': String(rate) } : undefined;
        const end = clipEnd({ src: 'host.mp4', at, speed, time: [from, until], attrs }, (until - from) / speed);
        pieces.push({ at, end, from, to: until });
      };
      for (const op of plan.ops) if (op.op === 'split' && 'left' in op) {
        push(op.left, op.frameCut);
        at = Number(op.right.at ?? moves.get(op.rightId!));
        if (pieces.length === plan.segments.length - 1) push(op.right, op.frameCut);
      }
      assert.equal(pieces.length, plan.segments.length);
      const boundary = moves.get('next') ?? next.startMs / 1000;
      const detail = [shape, to, fps, offset].join(' / ');
      for (let frame = Math.ceil(start * fps); frame / fps < boundary; frame++) {
        const t = frame / fps;
        const owners = pieces.filter(p => p.at <= t && t < p.end);
        assert.equal(owners.length, 1, detail + ' frame ' + frame);
      }
      near(pieces[0]!.from, source, 1e-10);
      near(pieces.at(-1)!.to, source + 1.2, 1e-10);
      for (let i = 1; i < pieces.length; i++) {
        near(pieces[i - 1]!.end, pieces[i]!.at, 1e-10);
        near(pieces[i - 1]!.to, pieces[i]!.from, 1e-10);
      }
      near(pieces.at(-1)!.end, boundary, 1e-10);
      near(boundary, start + plan.curve.duration, 0.000501);
    }
  }
});

test('generated piece IDs cannot target an existing clip and disabling ripple cannot cover its neighbour', () => {
  const neighbour = clip({ id: 'c1-r1', startMs: 7000, endMs: 9000 });
  const tracks = model([clip(), neighbour]);
  const plan = planSpeedRampOps(tracks, 'c1', { from: 0.8, to: 1.6, shape: 'linear', fps: 30 });
  assert.ok(plan.ok);
  for (const op of plan.ops) if (op.op === 'split' && 'left' in op) {
    assert.notEqual(op.rightId, neighbour.id);
    assert.notEqual(op.clip, neighbour.id);
  }
  const unsafe = planSpeedRampOps(tracks, 'c1', { from: 0.8, to: 1.6, shape: 'hold', fps: 30, ripple: false });
  assert.equal(unsafe.ok, false);
});
