import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpeech, planDuckingKeys } from './voice-detect.mjs';
import { parseSceneScores, splitScenes, parseEnergy, beatCuts } from './shot-detect.mjs';

test('silencedetect output becomes speech spans and editable music gain keys', () => {
  const log = [
    '[silencedetect @ 0x1] silence_start: 0.000',
    '[silencedetect @ 0x1] silence_end: 1.200 | silence_duration: 1.200',
    '[silencedetect @ 0x1] silence_start: 3.400',
    '[silencedetect @ 0x1] silence_end: 3.500 | silence_duration: 0.100',
    '[silencedetect @ 0x1] silence_start: 6.000',
    '[silencedetect @ 0x1] silence_end: 8.000 | silence_duration: 2.000',
  ].join('\n');
  const parsed = parseSpeech(log, { duration: 8 });
  assert.deepEqual(parsed.silences, [{ from: 0, to: 1.2 }, { from: 3.4, to: 3.5 }, { from: 6, to: 8 }]);
  assert.deepEqual(parsed.speechSpans, [{ from: 1.2, to: 6 }]);
  const duck = planDuckingKeys(parsed.speechSpans, { musicLevel: -12, ramp: 0.15, duration: 8 });
  assert.equal(duck.duck, 0.251);
  assert.deepEqual(duck.keys[0], [0, 1]);
  assert.equal(duck.keys[1][0], 1.05);
  assert.equal(duck.keys[2][0], 1.2);
  assert.equal(duck.keys[2][1], 0.251);
  assert.equal(duck.keys.at(-1)[0], 8);
  // short pauses inside speech do not pump the music
  const two = planDuckingKeys([{ from: 1, to: 2 }, { from: 2.1, to: 3 }], { ramp: 0.15 });
  assert.equal(two.speechSpans.length, 1);
  assert.deepEqual(two.speechSpans, [{ from: 1, to: 3 }]);
  assert.equal(two.keys.filter((k) => k[1] === 1).length, 3);
});

test('scene scores separate a brief flash from fast cuts and keep long shots', () => {
  const log = [
    '[Parsed_showinfo_1 @ 0x1] n: 0 pts_time:0.000 lavfi.scene_score=0.010',
    '[Parsed_showinfo_1 @ 0x1] n: 1 pts_time:2.000 lavfi.scene_score=0.820',
    '[Parsed_showinfo_1 @ 0x1] n: 2 pts_time:2.060 lavfi.scene_score=0.840',
    '[Parsed_showinfo_1 @ 0x1] n: 3 pts_time:5.000 lavfi.scene_score=0.750',
    '[Parsed_showinfo_1 @ 0x1] n: 4 pts_time:5.050 lavfi.scene_score=0.760',
    '[Parsed_showinfo_1 @ 0x1] n: 5 pts_time:5.100 lavfi.scene_score=0.770',
    '[Parsed_showinfo_1 @ 0x1] n: 6 pts_time:12.000 lavfi.scene_score=0.910',
  ].join('\n');
  const candidates = parseSceneScores(log);
  assert.equal(candidates.length, 7);
  const split = splitScenes(candidates, { flashGap: 0.12, minScore: 0.3 });
  assert.equal(split.flashes, 1);
  assert.equal(split.fastSequences, 1);
  assert.deepEqual(split.cuts.map((c) => c.t), [5, 5.05, 5.1, 12]);
  assert.deepEqual(splitScenes([]).cuts, []);
});

test('audio energy envelope produces editable beat suggestions', () => {
  const log = [
    '[Parsed_ametadata_1 @ 0x1] frame:0 pts_time:0.0', 'lavfi.astats.Overall.RMS_level=-30',
    '[Parsed_ametadata_1 @ 0x1] frame:1 pts_time:0.5', 'lavfi.astats.Overall.RMS_level=-12',
    '[Parsed_ametadata_1 @ 0x1] frame:2 pts_time:1.0', 'lavfi.astats.Overall.RMS_level=-28',
    '[Parsed_ametadata_1 @ 0x1] frame:3 pts_time:1.5', 'lavfi.astats.Overall.RMS_level=-10',
    '[Parsed_ametadata_1 @ 0x1] frame:4 pts_time:2.0', 'lavfi.astats.Overall.RMS_level=-31',
  ].join('\n');
  assert.deepEqual(beatCuts(parseEnergy(log), { thresholdDb: -20, minGap: 0.25 }).beats, [0.5, 1.5]);
  assert.deepEqual(beatCuts([]).beats, []);
});
