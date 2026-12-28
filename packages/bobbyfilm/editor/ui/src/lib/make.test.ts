import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ASPECT, clampAspect, frameRatio, ratioOf } from './make.ts';

test('A8: frames up to 10:1 and 1:10 are kept, beyond that they are clamped to the limit', () => {
  assert.equal(MAX_ASPECT, 10);
  assert.equal(clampAspect('10:1'), '10:1');
  assert.equal(clampAspect('1:10'), '1:10');
  assert.equal(clampAspect('21:9'), '21:9');
  assert.equal(clampAspect('20:1'), '10:1');
  assert.equal(clampAspect('1:20'), '1:10');
  assert.equal(clampAspect('bad'), 'bad');
  assert.equal(ratioOf('10:1'), '10:1');
  assert.equal(ratioOf('1:10'), '1:10');
  assert.equal(ratioOf('20:1'), '10:1');
  assert.equal(ratioOf('1:20'), '1:10');
  /* a model that only makes its own ratios still wins over the shape asked for */
  assert.equal(ratioOf('10:1', { ratios: ['16:9', '9:16'] }), '16:9');
  assert.equal(frameRatio(10800, 1080), '10:1');
  assert.equal(frameRatio(1080, 10800), '1:10');
});
