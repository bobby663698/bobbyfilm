// @ts-check
/** A shipped build whose main process calls a helper method it lacks shows "is not a function" in editor.log, not
 *  necessarily the word "error". The report must still say what broke. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { logTrouble, formatReport, ffmpegNewEnough, MIN_FFMPEG } from './doctor.mjs';

test('a missing-method TypeError is kept in the log excerpt', () => {
  const lines = [
    'BobbyFilm Editor · http://127.0.0.1:4747',
    'TypeError: tabs.offSidebar is not a function',
    '    at tellTabs (file:///app.asar/src/main.mjs:413:22)',
  ];
  const trouble = logTrouble(lines.join('\n'));
  assert.ok(trouble.some((line) => /is not a function/.test(line)), 'the missing method appears in the report');
});

test('a report names the broken build and the fix when a startup call is missing', () => {
  const checks = [{ label: 'BobbyFilm', text: '0.5.7 (npm)' }, {
    label: 'Desktop', text: 'a startup call is missing from the shipped code',
    problem: 'tabs.offSidebar is not a function. Install the latest release',
  }];
  const text = formatReport(checks);
  assert.match(text, /tabs\.offSidebar is not a function/);
  assert.match(text, /Install the latest release/);
});

test('an ffmpeg too old to export with is told apart from one that is new enough', () => {
  /* 5.1 is the oldest that has the options the export uses (-fps_mode, -enc_time_base) */
  assert.equal(MIN_FFMPEG, '5.1');
  assert.equal(ffmpegNewEnough('9.0.2-essentials_build-www.gyan.dev'), true);
  assert.equal(ffmpegNewEnough('7.1'), true);
  assert.equal(ffmpegNewEnough('6.0'), true);
  assert.equal(ffmpegNewEnough('5.1.1'), true);
  assert.equal(ffmpegNewEnough('5.1'), true);
  assert.equal(ffmpegNewEnough('5.0'), false, '5.0 has no -fps_mode');
  assert.equal(ffmpegNewEnough('4.4.1'), false);
  assert.equal(ffmpegNewEnough('3.0.1'), false);
  /* a snapshot of 2018: its number is a commit count, not a version, so it is older than any version */
  assert.equal(ffmpegNewEnough('N-92722-gf22fcd4483'), false);
  assert.equal(ffmpegNewEnough(''), false);
  assert.equal(ffmpegNewEnough('(unknown)'), false);
});
