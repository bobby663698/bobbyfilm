// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRange } from './review-media.mjs';

test('M1: no range means the whole file', () => {
  assert.equal(parseRange('', 1000), null);
  assert.equal(parseRange('bytes=0-', 0), null);
});

test('M2: an open-ended range goes to the last byte', () => {
  assert.deepEqual(parseRange('bytes=200-', 1000), { start: 200, end: 999 });
});

test('M3: a closed range is clamped inside the file', () => {
  assert.deepEqual(parseRange('bytes=100-499', 1000), { start: 100, end: 499 });
  assert.deepEqual(parseRange('bytes=900-5000', 1000), { start: 900, end: 999 });
});

test('M4: a start past the end is clamped; bad header is ignored', () => {
  assert.deepEqual(parseRange('bytes=5000-', 1000), { start: 999, end: 999 });
  assert.equal(parseRange('nonsense', 1000), null);
});
