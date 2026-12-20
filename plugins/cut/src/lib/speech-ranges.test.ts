import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retakeGroupRisk, retakeGroups, speechRanges, speechSentences, wordsFromCues, type CueLike } from './speech-ranges.ts';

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


/** cues in film ms for words in source seconds of one clip: filmMs = startMs + (sourceMs - inMs) / speed */
function takeCues(startMs: number, inMs: number, speed: number, words: [string, number, number][]): CueLike[] {
  const film = (sec: number) => startMs + (sec * 1000 - inMs) / speed;
  return [{ startMs: film(words[0]![1]), durMs: Math.max(1, film(words.at(-1)![2]) - film(words[0]![1])), text: words.map((w) => w[0]).join(' '),
    words: words.map(([text, a, b]) => ({ text, startMs: film(a), durMs: film(b) - film(a) })) }];
}

test('sentences split at a 650 ms pause and follow the constant-speed mapping exactly', () => {
  /* clip starts at 1 s on the film, at 0.5 s in its source, at 1.5x: source 0.5 s lands at film 1 s */
  const cues = takeCues(1000, 500, 1.5, [['hello', 0.5, 0.9], ['world', 0.9, 1.2], ['again', 2.0, 2.3]]);
  const rows = speechSentences({ clipId: 'c1', src: 'm.mp4', startMs: 1000, endMs: 4000, inMs: 500, speed: 1.5, cues });
  assert.deepEqual(rows.map((r) => [r.text, Math.round(r.startMs), Math.round(r.endMs)]), [
    ['helloworld', 1000, Math.round(1000 + (1200 - 500) / 1.5)],
    ['again', Math.round(1000 + (2000 - 500) / 1.5), Math.round(1000 + (2300 - 500) / 1.5)],
  ]);
});

test('retake groups count separate recordings of the same sentence, and the same source reference only once', () => {
  const words: [string, number, number][] = [['same', 0, 0.2], ['price', 0.2, 0.5]];
  const a = { clipId: 'a', src: 'm.mp4', startMs: 0, endMs: 2000, inMs: 0, speed: 1, cues: takeCues(0, 0, 1, words) };
  const duplicate = { clipId: 'a-again', src: 'm.mp4', startMs: 5000, endMs: 7000, inMs: 0, speed: 1, cues: takeCues(5000, 0, 1, words) };
  const b = { clipId: 'b', src: 'm.mp4', startMs: 2000, endMs: 4000, inMs: 3000, speed: 1, cues: takeCues(2000, 3000, 1, [['same', 3, 3.2], ['price', 3.2, 3.5]]) };
  const c = { clipId: 'c', src: 'n.mp4', startMs: 4000, endMs: 6000, inMs: 1000, speed: 1, cues: takeCues(4000, 1000, 1, [['same', 1, 1.2], ['price', 1.2, 1.5]]) };
  assert.deepEqual(retakeGroups([a, duplicate]), []);
  const groups = retakeGroups([a, duplicate, b, c]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0]!.takes.map((t) => t.clipId), ['a', 'b', 'c']);
  assert.equal(groups[0]!.text, 'sameprice');
  /* a changed amount or an opposite is a different sentence: never offered as a retake */
  const other = { clipId: 'd', src: 'o.mp4', startMs: 8000, endMs: 9000, inMs: 0, speed: 1,
    cues: takeCues(8000, 0, 1, [['same', 0, 0.2], ['price', 0.2, 0.5], ['ninety', 0.6, 0.9]]) };
  assert.deepEqual(retakeGroups([a, other]), []);
});

test('keeps the spoken wording and flags deliberate repeats for a person to check', () => {
  const rows = speechRanges({ words: [
    { text: 'Very,', start: 0, end: 0.3 },
    { text: 'very', start: 0.35, end: 0.6 },
    { text: 'good', start: 0.65, end: 0.9 },
  ] });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]!.risk, ['emphasis']);
  const sentences = speechSentences({ clipId: 'c1', src: 'm.mp4', startMs: 0, endMs: 2000, inMs: 0, speed: 1,
    cues: takeCues(0, 0, 1, [['Same', 0, 0.2], ['price', 0.2, 0.5]]) });
  assert.equal(sentences[0]!.spoken, 'Same price');
});

test('flags protected wording differences and showing gestures in retakes until a person marks them', () => {
  const one = { clipId: 'a', src: 'm.mp4', startMs: 0, endMs: 2000, inMs: 0, speed: 1,
    cues: takeCues(0, 0, 1, [['costs', 0, 0.2], ['$10', 0.2, 0.5]]) };
  const two = { clipId: 'b', src: 'n.mp4', startMs: 2000, endMs: 4000, inMs: 0, speed: 1,
    cues: takeCues(2000, 0, 1, [['costs', 0, 0.2], ['$10!', 0.2, 0.5]]) };
  const protectedGroup = retakeGroups([one, two])[0]!;
  assert.deepEqual(retakeGroupRisk(protectedGroup), ['protected']);

  const show = (clipId: string, startMs: number, src: string) => ({ clipId, src, startMs, endMs: startMs + 2000, inMs: 0, speed: 1,
    cues: takeCues(startMs, 0, 1, [['look', 0, 0.2], ['at', 0.2, 0.35], ['this', 0.35, 0.6]]) });
  const gestureGroup = retakeGroups([show('a', 0, 'm.mp4'), show('b', 2000, 'n.mp4')])[0]!;
  assert.deepEqual(retakeGroupRisk(gestureGroup), ['gesture']);
  assert.deepEqual(retakeGroupRisk(gestureGroup, () => 'no'), []);
  assert.deepEqual(retakeGroupRisk(gestureGroup, (take) => (take.clipId === 'a' ? 'no' : 'unknown')), ['gesture']);
});
