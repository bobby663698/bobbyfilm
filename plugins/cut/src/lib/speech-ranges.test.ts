import assert from 'node:assert/strict';
import { test } from 'node:test';
import { speechRanges, wordsFromCues } from './speech-ranges.ts';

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

test('reads local transcription\'s token/start/end and token/startSec/endSec words as the same words', () => {
  const words = [
    { text: 'I', start: 0, end: 0.2 }, { text: 'I', start: 0.25, end: 0.4 },
    { text: 'like', start: 1.3, end: 1.6 },
  ];
  const token = words.map((w) => ({ token: w.text, start: w.start, end: w.end }));
  assert.deepEqual(speechRanges({ words: token }), speechRanges({ words }));
  const seconds = words.map((w) => ({ token: w.text, startSec: w.start, endSec: w.end }));
  assert.deepEqual(speechRanges({ words: seconds }), speechRanges({ words }));
  assert.deepEqual(speechRanges({ words: token }).map(({ reason, startMs, endMs }) => [reason, startMs, endMs]), [
    ['repeat', 250, 400], ['pause', 520, 1180],
  ]);
});

test('one clip\'s cues on the film become its words in source seconds', () => {
  /* the clip starts at 10 s on the film, at 2 s in its source, at double speed */
  const cues = [{ startMs: 10000, durMs: 1000, text: 'I I', words: [
    { text: 'I', startMs: 10000, durMs: 100 }, { text: 'I', startMs: 10100, durMs: 300 },
  ] }];
  const { words } = wordsFromCues(cues, { startMs: 10000, inMs: 2000, speed: 2 });
  assert.deepEqual(words, [{ text: 'I', start: 2, end: 2.2 }, { text: 'I', start: 2.2, end: 2.8 }]);
  assert.deepEqual(speechRanges({ words }).map(({ reason, startMs, endMs }) => [reason, startMs, endMs]), [[ 'repeat', 2200, 2800 ]]);
});
