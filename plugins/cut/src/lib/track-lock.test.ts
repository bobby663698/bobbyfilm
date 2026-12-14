import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anyLocked, lockedEdits, trackLockedAt } from './track-lock.ts';

const doc = { tracks: [{}, { locked: true }, { locked: false }] };

test('a clip is locked by its track, read from its place', () => {
  assert.equal(trackLockedAt(doc, 'bobbyfilm.html#1.0'), true);
  assert.equal(trackLockedAt(doc, 'bobbyfilm.html#0.3'), false);
  assert.equal(trackLockedAt(doc, 'bobbyfilm.html#2.0'), false);
  assert.equal(trackLockedAt(doc, 'bobbyfilm.html#9.0'), false, 'no such track');
  assert.equal(trackLockedAt(doc, 'bobbyfilm.html#1.0#title'), false, 'not a clip place');
  assert.equal(trackLockedAt(doc, null), false);
  assert.equal(trackLockedAt(null, 'bobbyfilm.html#1.0'), false);
});

test('every edit of a clip on a locked track is refused; switching the track is not', () => {
  const edits = [
    { loc: 'bobbyfilm.html#1.0', prop: 'box' },
    { loc: 'bobbyfilm.html#1.1', prop: 'overrides' },
    { loc: 'bobbyfilm.html#1.0', prop: 'at' },
    { loc: 'bobbyfilm.html#0.0', prop: 'box' },
    { loc: 'bobbyfilm.html#1.0', prop: 'locked' },
    { loc: 'bobbyfilm.html#1.0', prop: 'hidden' },
    { loc: 'bobbyfilm.html#1.0', prop: 'trackOrder' },
  ];
  assert.deepEqual(lockedEdits(edits, doc).map((e) => `${e.loc} ${e.prop}`), ['bobbyfilm.html#1.0 box', 'bobbyfilm.html#1.1 overrides', 'bobbyfilm.html#1.0 at']);
  assert.equal(anyLocked(doc, ['bobbyfilm.html#0.0', undefined]), false);
  assert.equal(anyLocked(doc, ['bobbyfilm.html#0.0', 'bobbyfilm.html#1.2']), true);
});
