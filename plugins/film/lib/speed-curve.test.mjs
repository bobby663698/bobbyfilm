import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEED_CURVE_SHAPES, SPEED_CURVE_MIN, SPEED_CURVE_MAX,
  shapeAt, shapeIntegral, shapeMean, speedCurveAt, buildSpeedCurve, speedCurveSegments, planSpeedRamp, composeSpeedMaps,
} from './speed-curve.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('all six shapes integrate to their analytic mean and stay in 0.1–10', () => {
  assert.deepEqual([...SPEED_CURVE_SHAPES], ['linear', 'easeIn', 'easeOut', 'easeInOut', 'S', 'hold']);
  for (const shape of SPEED_CURVE_SHAPES) {
    // numeric Simpson check of the antiderivative
    const n = 2000;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += shapeAt(shape, (i + 0.5) / n) / n;
    near(shapeIntegral(shape, 1), shapeMean(shape), 1e-9);
    near(sum, shapeMean(shape), 1e-3);
    const ramp = buildSpeedCurve({ srcIn: 2, srcOut: 10, from: SPEED_CURVE_MIN, to: SPEED_CURVE_MAX, shape });
    assert.equal(ramp.ok, true, shape);
    for (let i = 0; i <= 20; i++) {
      const v = speedCurveAt(ramp, i / 20);
      assert.ok(v >= SPEED_CURVE_MIN - 1e-9 && v <= SPEED_CURVE_MAX + 1e-9, `${shape} speed ${v}`);
    }
    near(ramp.sourceAt(ramp.duration), 10, 1e-6);
    near(ramp.timeAt(10), ramp.duration, 1e-6);
    near(ramp.timeAt(ramp.sourceAt(ramp.duration * 0.37)), ramp.duration * 0.37, 1e-5);
  }
  assert.equal(buildSpeedCurve({ srcIn: 0, srcOut: 4, from: 0.05, to: 2, shape: 'linear' }).reason, 'SPEED_OUT_OF_RANGE');
  assert.equal(buildSpeedCurve({ srcIn: 0, srcOut: 4, from: 1, to: 11, shape: 'linear' }).reason, 'SPEED_OUT_OF_RANGE');
  assert.equal(buildSpeedCurve({ srcIn: 0, srcOut: 4, from: 1, to: 2, shape: 'bounce' }).reason, 'BAD_SHAPE');
});

test('constant-speed pieces reproduce the exact source and film span for every shape', () => {
  for (const shape of SPEED_CURVE_SHAPES) {
    const curve = buildSpeedCurve({ srcIn: 1.5, srcOut: 6.5, from: 0.4, to: 2.5, shape });
    const segs = speedCurveSegments(curve, 30);
    assert.ok(segs.length > 0);
    near(segs[0].t, 0);
    near(segs.at(-1).end, curve.duration);
    near(segs[0].from, 1.5);
    near(segs.at(-1).to, 6.5);
    let src = segs[0].from;
    for (const s of segs) {
      near(s.from, src, 1e-8);
      near(s.speed * (s.end - s.t), s.to - s.from, 1e-8);
      src = s.to;
    }
    near(src, 6.5, 1e-8);
  }
});

test('ramp maps subtitles, keyframes, audio, cut points and equivalent speed on one clock', () => {
  const ramp = planSpeedRamp({ srcIn: 0, srcOut: 12, from: 0.5, to: 2, shape: 'easeInOut', before: 1 });
  assert.equal(ramp.ok, true);
  near(ramp.equivalentSpeed, 12 / ramp.duration);
  const cue = ramp.mapCue({ start: 3, end: 5 });
  const keys = ramp.mapKeyframes([{ t: 1, v: 0 }, { t: 4, v: 1 }]);
  const audio = ramp.mapAudio({ start: 3, end: 5 });
  const cut = ramp.cutPointAt(3);
  near(cue.start, cut);
  near(audio.start, cut);
  near(keys[0].t, ramp.timeAt(1));
  assert.ok(cue.start < cue.end && cue.end <= ramp.duration + 1e-6);
  assert.ok(keys[0].t < keys[1].t && keys[1].t <= ramp.duration + 1e-6);
  // a second ramp chained on top keeps the same source↔film correspondence
  const second = composeSpeedMaps([
    { ramp: { srcIn: 0, srcOut: 12, from: 0.5, to: 2, shape: 'easeInOut' } },
    { factor: 1.5 },
    { ramp: { srcIn: 0, srcOut: 12, from: 1, to: 0.5, shape: 'S' } },
  ], { srcIn: 0, srcOut: 12 });
  assert.equal(second.ok, true);
  near(second.timeAt(0), 0);
  near(second.sourceAt(second.duration), 12, 1e-5);
  near(second.sourceAt(second.timeAt(6)), 6, 1e-5);
});

test('extreme slow, fast and abrupt ramps keep exact duration and invertible maps', () => {
  for (const [from, to, shape] of [
    [0.1, 0.1, 'linear'], [10, 10, 'linear'], [0.1, 10, 'hold'],
    [10, 0.1, 'S'], [0.1, 10, 'easeOut'], [10, 0.1, 'easeIn'],
  ]) {
    const c = buildSpeedCurve({ srcIn: 0, srcOut: 12, from, to, shape });
    assert.equal(c.ok, true);
    assert.ok(c.duration > 0 && Number.isFinite(c.duration));
    near(c.sourceAt(c.duration), 12, 1e-6);
    for (const t of [0, c.duration * 0.25, c.duration * 0.5, c.duration * 0.75, c.duration]) {
      near(c.timeAt(c.sourceAt(t)), t, 1e-5);
    }
    const segs = speedCurveSegments(c, 30);
    near(segs.reduce((sum, s) => sum + (s.end - s.t), 0), c.duration, 1e-6);
    near(segs.reduce((sum, s) => sum + (s.to - s.from), 0), 12, 1e-6);
  }
});
