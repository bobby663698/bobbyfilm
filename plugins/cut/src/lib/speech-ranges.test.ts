import assert from 'node:assert/strict';
import { test } from 'node:test';
import { speechRanges } from './speech-ranges.ts';

test('proposes a pause and repeated word from source time', () => {
  const rows = speechRanges({ words: [
    { text: 'Very,', start: 0, end: 0.3 },
    { text: 'very', start: 0.3, end: 0.6 },
    { text: 'soft', start: 1.5, end: 1.9 },
  ] });
  assert.deepEqual(rows.map(({ reason, startMs, endMs }) => [reason, startMs, endMs]), [
    ['repeat', 300, 600], ['pause', 720, 1380],
  ]);
  assert.throws(() => speechRanges({ words: [{ text: 'bad', start: -1, end: 1 }] }));
});
