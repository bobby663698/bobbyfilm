import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameSeconds, gridFrameMs, nudgeFrame } from './cover-frame.ts';

/* P1-1: cover frame stepping must follow the project's real frame rate, not a hard-coded 30 fps */
test('nudgeFrame advances one real frame at 25, 30, 30000/1001 and 60 fps without repeats', () => {
  for (const fps of [25, 30, 30000 / 1001, 60]) {
    const step = frameSeconds(fps);
    const duration = 2;
    const times = [];
    let at = 0;
    for (let i = 0; i < 5; i++) { at = nudgeFrame(at, 1, duration, fps); times.push(at); }
    for (let i = 0; i < times.length; i++) assert.ok(Math.abs(times[i] - (i + 1) * step) < 1e-9, `${fps} fps: frame ${i + 1}`);
    assert.equal(nudgeFrame(0, -1, duration, fps), 0, 'cannot go before the first frame');
    assert.equal(nudgeFrame(times[times.length - 1]!, -1, duration, fps), times[times.length - 2], 'one frame back');
    const last = Math.floor(duration / step);
    assert.equal(nudgeFrame(last * step, 1, duration, fps), last * step, 'clamped at the last frame');
  }
  /* 25 fps: 0.04, 0.08, 0.12 — a 30 fps grid would give 0.033…, 0.066… and repeat frames */
  assert.notEqual(nudgeFrame(0, 1, 2, 25), nudgeFrame(0, 1, 2, 30));
});

test('gridFrameMs snaps to the project frame rate on close zoom', () => {
  assert.equal(gridFrameMs(123, 50, 25), 120, '3 frames at 25 fps');
  assert.equal(gridFrameMs(123, 50, 60), 117, '7 frames at 60 fps');
  assert.equal(gridFrameMs(123, 50, 30), 133, '4 frames at 30 fps');
  /* every snapped close-zoom moment is a whole frame of the project's rate */
  for (const fps of [25, 30, 30000 / 1001, 60]) {
    for (const ms of [0, 33, 40, 100, 123, 777, 1234]) {
      const step = 1000 / fps;
      assert.ok(Math.abs(gridFrameMs(ms, 50, fps) / step - Math.round(gridFrameMs(ms, 50, fps) / step)) < 0.05, `${fps} fps @ ${ms} ms`);
    }
  }
  assert.equal(gridFrameMs(1234, 100, 25), 1200, 'coarse zoom stays on a tenth of a second');
  assert.equal(gridFrameMs(1234, 100, 0), 1200, 'an invalid fps falls back to 30 fps');
});
