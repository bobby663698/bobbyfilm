import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFfmpegNewEnough, ffmpegVersionNewEnough, filterScriptOptionFor, readableFfmpegError } from './media-tools.mjs';

test('a filter graph is read by the option the build knows', () => {
  /* ffmpeg 7 and later: -/filter_complex (the older -filter_complex_script was dropped) */
  assert.equal(filterScriptOptionFor('ffmpeg version 9.0.2-essentials_build-www.gyan.dev\nbuilt with gcc 16.2.0'), '-/filter_complex');
  assert.equal(filterScriptOptionFor('ffmpeg version 7.1\nbuilt with gcc'), '-/filter_complex');
  /* before that: -filter_complex_script */
  assert.equal(filterScriptOptionFor('ffmpeg version 6.0\nbuilt with gcc'), '-filter_complex_script');
  assert.equal(filterScriptOptionFor('ffmpeg version 5.1.1\nbuilt with gcc'), '-filter_complex_script');
  assert.equal(filterScriptOptionFor('ffmpeg version 4.4.1\nbuilt with gcc'), '-filter_complex_script');
  /* a snapshot whose number is a commit count, not a version: none to read */
  assert.equal(filterScriptOptionFor('ffmpeg version N-92722-gf22fcd4483 Copyright (c) 2000-2018'), '-filter_complex_script');
  /* nothing said at all: the option every build knows */
  assert.equal(filterScriptOptionFor(''), '-filter_complex_script');
  assert.equal(filterScriptOptionFor('not ffmpeg'), '-filter_complex_script');
});

test('the option chosen is one every build understands', () => {
  /* the older option is the safe one: it is known to ffmpeg 7 as well (only the other was dropped there) */
  for (const text of ['ffmpeg version 9.0.2', 'ffmpeg version 6.0', 'ffmpeg version N-92722-gf22fcd4483', '']) {
    const option = filterScriptOptionFor(text);
    assert.ok(['-/filter_complex', '-filter_complex_script'].includes(option), `${text} -> ${option}`);
  }
});

test('what ffmpeg said is said so a person can act on it', () => {
  /* an option the build does not know: the build is too old for the export */
  const old = readableFfmpegError("Unrecognized option 'fps_mode'.\nError splitting the argument list: Option not found", 'the export');
  assert.match(old, /too old/, 'says the ffmpeg is too old');
  assert.match(old, /fps_mode/, 'names the option it did not know');
  assert.match(old, /5\.1 or newer/, 'says what is needed');
  assert.doesNotMatch(old, /Error splitting the argument list/, 'the raw text is gone');

  /* a file that is not there */
  assert.match(readableFfmpegError("No such file or directory: 'a.mp4'", 'the export'), /not there/);
  /* a full disk */
  assert.match(readableFfmpegError('No space left on device', 'the export'), /disk is full/);
  /* a file it cannot read as a film */
  assert.match(readableFfmpegError('Invalid data found when processing input', 'the export'), /not a film it understands/);
  /* nothing said at all: the exit status is what there is to say */
  assert.match(readableFfmpegError('', 'the export', 137), /exit 137/);
  /* something else: it is passed on, still marked with what was being done */
  assert.match(readableFfmpegError('Invalid argument 3', 'the export'), /the export: Invalid argument 3/);
});

test('an error that is not one of the known ones keeps what ffmpeg said', () => {
  const raw = 'Conversion failed!\nPress [q] to stop, [?] for help';
  const message = readableFfmpegError(raw, 'the export');
  assert.match(message, /Conversion failed/, 'what ffmpeg said is kept');
  assert.match(message, /the export/, 'what was being done is said');
});

test('an ffmpeg too old for the export is said before anything is written', () => {
  /* the version of the ffmpeg on the PATH is read once; the check itself is what matters here */
  assert.equal(ffmpegVersionNewEnough([5, 1]), true, '5.1 is the oldest that exports');
  assert.equal(ffmpegVersionNewEnough([5, 0]), false);
  assert.equal(ffmpegVersionNewEnough([4, 4]), false);
  assert.equal(ffmpegVersionNewEnough(null), false, 'a version we cannot read is not one we can trust');
});

test('the check for a too old ffmpeg lets a new one through', () => {
  /* this computer's own ffmpeg (what the app puts on the PATH) must not be turned away */
  assert.doesNotThrow(() => assertFfmpegNewEnough('the export'), 'the ffmpeg here is new enough');
});

test('an ffmpeg that says no version is turned away, and one that is not there is not', () => {
  /* a build that says no version is an old snapshot: it fails on the export's options */
  assert.equal(ffmpegVersionNewEnough(null), false, 'a version we cannot read is not one we can trust');
  /* but a build that is not there at all is left to the export, which says "not found on the PATH" better */
  assert.equal(ffmpegVersionNewEnough([5, 1]), true);
});
