import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcilePicked, shiftRange, sortRecycled, type RecycledRow } from './recycle-selection.ts';

const rows = (): RecycledRow[] => [
  { id: 'A', name: 'A', at: '2026-12-20T10:00:00Z', size: 10 },
  { id: 'B', name: 'B', at: '2026-12-21T10:00:00Z', size: 30 },
  { id: 'C', name: 'C', at: '2026-12-22T10:00:00Z', size: 20 },
  { id: 'D', name: 'D', at: '2026-12-23T10:00:00Z', size: 40 },
];

test('sorting and shift selection share one order and stable ids', () => {
  const byName = sortRecycled(rows(), 'name');
  assert.deepEqual(byName.map((r) => r.id), ['A', 'B', 'C', 'D']);
  /* in the by-size order the visible row between B and A is C, so Shift picks exactly what is shown */
  const bySize = sortRecycled(rows(), 'size');
  assert.deepEqual(bySize.map((r) => r.id), ['D', 'B', 'C', 'A']);
  assert.deepEqual(shiftRange(bySize, 'A', 'B'), ['B', 'C', 'A']);
  assert.deepEqual(shiftRange(bySize, 'B', 'A'), ['B', 'C', 'A']);
  assert.deepEqual(shiftRange(sortRecycled(rows(), 'deleted'), 'A', 'C'), ['C', 'B', 'A']);
});

test('a filtered or reordered list never leaves a hidden id selected', () => {
  const all = sortRecycled(rows(), 'name');
  assert.deepEqual(reconcilePicked(all, ['A', 'B', 'D']), ['A', 'B', 'D']);
  const filtered = all.filter((r) => r.name !== 'B');
  assert.deepEqual(reconcilePicked(filtered, ['A', 'B', 'D']), ['A', 'D']);
  assert.deepEqual(shiftRange(filtered, 'B', 'D'), ['D'], 'an anchor that is no longer shown cannot extend a range');
});
