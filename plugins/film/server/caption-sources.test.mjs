// @ts-check
/**
 * X01 / Codex §5-09: word-level and line-level caption sources stay honest about where the words and their times
 * came from, across real WebVTT cue markup and multiple languages. Estimated timing is never called measured.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionSources, estimatedTiming, wordsSurviveRetiming } from './caption-sources.mjs';

const VTT = `WEBVTT

c1
00:00:00.500 --> 00:00:02.000
Lady <c>Dior</c> 的名字

c2
00:00:02.100 --> 00:00:03.500
Un sac Lady Dior

c3
00:00:03.600 --> 00:00:05.000
レディ・ディオールの名前

c4
00:00:05.100 --> 00:00:06.500
레이디 디오르 이름

c5
00:00:06.600 --> 00:00:08.000
El nombre de Lady Dior
`;

test('caption sources keep spoken words, corrections and written copy distinct across five languages', () => {
  const r = captionSources(VTT, { corrections: { c1: 'Lady Dior 的名字' }, copy: { c2: 'A Lady Dior bag' } });
  assert.equal(r.ok, true);
  assert.equal(r.cues.length, 5);
  assert.deepEqual(r.cues.map((c) => c.source), ['corrected', 'copy', 'original', 'original', 'original']);
  assert.equal(r.cues[0].original, 'Lady Dior 的名字');
  assert.equal(r.cues[0].corrected, 'Lady Dior 的名字');
  assert.equal(r.cues[1].original, 'Un sac Lady Dior');
  assert.equal(r.cues[1].written, 'A Lady Dior bag');
  assert.match(r.cues[2].original, /レディ・ディオール/);
  assert.match(r.cues[3].original, /레이디 디오르/);
  assert.match(r.cues[4].original, /El nombre de Lady Dior/);
  for (const cue of r.cues) assert.equal(cue.timeSource, 'measured', 'VTT cues carry measured timing');
  const retimed = wordsSurviveRetiming(VTT);
  assert.equal(retimed.ok, true);
  assert.equal(retimed.intact, true);
  assert.deepEqual(retimed.before, retimed.after);
});

test('estimated word and line timing are explicitly marked as estimated, never measured', () => {
  const word = estimatedTiming({ text: 'Lady Dior 的名字', start: 0.5, end: 2, precision: 'word' });
  assert.equal(word.ok, true);
  assert.equal(word.timeSource, 'estimated');
  assert.equal(word.precision, 'word');
  assert.equal(word.words.map((w) => w.text.trim()).join(''), 'LadyDior的名字');
  assert.ok(word.words.length >= 3);
  assert.ok(word.words.every((w) => typeof w.at === 'number' && w.at >= 0.5 && w.at <= 2));
  assert.ok(word.words.every((w, i, all) => i === 0 || w.at >= all[i - 1].at), 'word times are ordered');
  assert.match(word.note, /估算/);

  const line = estimatedTiming({ text: 'Un sac Lady Dior', start: 2.1, end: 3.5, precision: 'line' });
  assert.equal(line.ok, true);
  assert.equal(line.timeSource, 'estimated');
  assert.equal(line.precision, 'line');
  assert.equal(estimatedTiming({}).ok, false);
});
