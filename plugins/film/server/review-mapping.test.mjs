// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timeMapping, toProjectMs } from './review-mapping.mjs';

test('MAP1: a full export on the same revision maps film time to project time unchanged', () => {
  const map = timeMapping({ reportRev: 'r1', projectRev: 'r1' });
  assert.equal(map.canJump, true);
  assert.equal(map.exportType, 'full');
  assert.equal(map.offsetMs, 0);
  assert.equal(toProjectMs(map, 4200), 4200);
});

test('MAP2: a single range export adds its start offset', () => {
  const map = timeMapping({ reportRev: 'r1', projectRev: 'r1', range: [10, 20] });
  assert.equal(map.canJump, true);
  assert.equal(map.exportType, 'range');
  assert.equal(toProjectMs(map, 1500), 11500);
});

test('MAP3: a version change forbids jumping (old seconds are never applied to a new project)', () => {
  const map = timeMapping({ reportRev: 'r1', projectRev: 'r2', range: [10, 20] });
  assert.equal(map.canJump, false);
  assert.equal(map.reason, 'version-changed');
  assert.equal(toProjectMs(map, 1500), null);
});

test('MAP4: a joined multi-range export cannot be mapped back', () => {
  const map = timeMapping({ reportRev: 'r1', projectRev: 'r1', ranges: [[0, 3], [6, 9]] });
  assert.equal(map.canJump, false);
  assert.equal(map.reason, 'joined-no-map');
  assert.equal(toProjectMs(map, 1500), null);
});

test('MAP5: a missing revision is treated as a version change, not a green light', () => {
  const map = timeMapping({ reportRev: null, projectRev: 'r1' });
  assert.equal(map.canJump, false);
  assert.equal(map.reason, 'version-changed');
});
