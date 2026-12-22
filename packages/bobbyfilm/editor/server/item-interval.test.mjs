// @ts-check
/* A03 (BF17 round 1): a mark on one stretch cannot prove the same physical item on a longer one. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmInterval } from './project-search.mjs';

const bindings = (...items) => Object.fromEntries(items.map(([a, b, itemId]) => [`${a}:${b}`, { itemId, proof: 'user-confirmed' }]));

test('an exact confirmed stretch is confirmed', () => {
  assert.deepEqual(confirmInterval(bindings([5000, 7000, 'bag-01']), 5000, 7000), { verdict: 'confirmed', itemId: 'bag-01', coveredMs: 2000 });
});

test('a 5–6 s mark cannot prove 5–7 s', () => {
  assert.equal(confirmInterval(bindings([5000, 6000, 'bag-01']), 5000, 7000).verdict, 'unknown');
});

test('two adjacent marks of the same item do prove the whole stretch', () => {
  assert.deepEqual(confirmInterval(bindings([5000, 6000, 'bag-01'], [6000, 7000, 'bag-01']), 5000, 7000), { verdict: 'confirmed', itemId: 'bag-01', coveredMs: 2000 });
});

test('an overlapping mark of a different item is a conflict, never a confirmation', () => {
  assert.equal(confirmInterval(bindings([5000, 7000, 'bag-01'], [5500, 6500, 'bag-02']), 5000, 7000).verdict, 'conflict');
});

test('an unknown item or no binding is unknown', () => {
  assert.equal(confirmInterval({}, 5000, 7000).verdict, 'unknown');
  assert.equal(confirmInterval(bindings([0, 1000, 'bag-01']), 5000, 7000).verdict, 'unknown');
});

test('an empty or reversed stretch is unknown', () => {
  assert.equal(confirmInterval(bindings([5000, 7000, 'bag-01']), 6000, 6000).verdict, 'unknown');
  assert.equal(confirmInterval(bindings([5000, 7000, 'bag-01']), 7000, 5000).verdict, 'unknown');
});

test('a partial overlap that does not reach the end stays unknown', () => {
  assert.equal(confirmInterval(bindings([4000, 6000, 'bag-01']), 5000, 7000).verdict, 'unknown');
});
