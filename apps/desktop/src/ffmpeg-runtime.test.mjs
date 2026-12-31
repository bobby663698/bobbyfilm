import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchFfmpeg, ffmpegIn, ffmpegNewEnough, ffmpegUsable, ffmpegUsableAsync, ffmpegOnPath, ffmpegOnPathAsync, parseFfmpegVersion, unzipEntry } from './ffmpeg-runtime.mjs';
import { zipFiles } from '../../../packages/bobbyfilm/editor/server/zip.mjs';

/** A response whose body comes in one piece. */
const answer = (bytes) => new Response(new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), { headers: { 'content-length': String(bytes.length) } });

test('a build whose checksum is not the pinned one is not kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-ffmpeg-'));
  const fetch = async () => answer(Buffer.from('not ffmpeg'));
  await assert.rejects(fetchFfmpeg(dir, { platform: 'darwin', arch: 'arm64', fetch }), /did not match its checksum/);
  assert.equal(ffmpegIn(dir, 'darwin'), false);
});

test('no build for a platform says so', async () => {
  await assert.rejects(fetchFfmpeg(mkdtempSync(join(tmpdir(), 'bf-ffmpeg-')), { platform: 'linux', arch: 'x64' }), /no ffmpeg to download for linux-x64/);
});

test('a download that fails is tried again, three times in all', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-ffmpeg-'));
  const asked = [];
  const fetch = async (url) => { asked.push(url.split('/').pop()); throw new TypeError('fetch failed'); };
  await assert.rejects(fetchFfmpeg(dir, { platform: 'win32', arch: 'x64', fetch }), /fetch failed/);
  assert.deepEqual(asked.filter((n) => n === 'ffmpeg-9.0.2-essentials_build.zip').length, 3, 'one archive, both programs in it');
});

test('a download that stops coming is stopped and tried again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-ffmpeg-'));
  let tries = 0;
  const fetch = async (url, { signal }) => {
    if (url.endsWith('ffmpeg-osx-x64')) tries++;
    /* fetch ends a body whose request is aborted with an error */
    return new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } }));
  };
  await assert.rejects(fetchFfmpeg(dir, { platform: 'darwin', arch: 'x64', fetch, stallMs: 50 }), /stalled/);
  assert.equal(tries, 3);
});

test('the installer\'s copy has FFmpeg\'s license and where its source is', async () => {
  /* the programs themselves are the pinned builds: a stand-in with the pinned checksum is not to be had, so this
     checks the license files only, with the programs already there */
  const dir = mkdtempSync(join(tmpdir(), 'bf-ffmpeg-'));
  writeFileSync(join(dir, 'ffmpeg'), '');
  writeFileSync(join(dir, 'ffprobe'), '');
  const asked = [];
  const fetch = async (url) => { asked.push(url); return answer(Buffer.from('GPL v3 text')); };
  await fetchFfmpeg(dir, { platform: 'darwin', arch: 'arm64', license: true, fetch });
  assert.deepEqual(asked, ['https://raw.githubusercontent.com/FFmpeg/FFmpeg/n8.1.2/COPYING.GPLv3'], 'the license of the version it is, nothing else');
  assert.equal(readFileSync(join(dir, 'LICENSE'), 'utf8'), 'GPL v3 text');
  assert.match(readFileSync(join(dir, 'SOURCE'), 'utf8'), /^FFmpeg 8\.1\.2,[^]*ffmpeg-8\.1\.2\.tar\.xz/);
});

test('a program comes out of a zip as it went in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-ffmpeg-'));
  const program = Buffer.from('MZ'.repeat(5000));
  await zipFiles(join(dir, 'build.zip'), [{ name: 'build/LICENSE', data: Buffer.from('license') }, { name: 'build/bin/ffmpeg.exe', data: program }]);
  const zip = readFileSync(join(dir, 'build.zip'));
  assert.deepEqual(unzipEntry(zip, 'build/bin/ffmpeg.exe'), program);
  assert.equal(unzipEntry(zip, 'build/LICENSE').toString(), 'license');
  assert.throws(() => unzipEntry(zip, 'build/bin/ffprobe.exe'), /has no build\/bin\/ffprobe\.exe/);
  assert.throws(() => unzipEntry(Buffer.from('not a zip'), 'x'), /not a zip/);
});

test('the version a build reports is read, and a snapshot without one is not', () => {
  /* a release: the number is its version */
  assert.deepEqual(parseFfmpegVersion('ffmpeg version 9.0.2-essentials_build-www.gyan.dev\nbuilt with gcc 16.2.0'), [9, 0]);
  assert.deepEqual(parseFfmpegVersion('ffmpeg version 5.1.1\nbuilt with gcc'), [5, 1]);
  assert.deepEqual(parseFfmpegVersion('ffmpeg version n6.0\nbuilt with gcc'), [6, 0]);
  /* a snapshot of 2018: its number is a commit count, not a version, so there is none to read */
  assert.equal(parseFfmpegVersion('ffmpeg version N-92722-gf22fcd4483 Copyright (c) 2000-2018'), null);
  /* nothing that says anything */
  assert.equal(parseFfmpegVersion(''), null);
  assert.equal(parseFfmpegVersion('not ffmpeg at all'), null);
});

test('a build too old to export with is not new enough, and one from 5.1 on is', () => {
  /* -fps_mode and -enc_time_base came with 5.1: older builds say "Unrecognized option" and every export fails */
  assert.equal(ffmpegNewEnough([5, 1]), true, '5.1 is the oldest that exports');
  assert.equal(ffmpegNewEnough([5, 0]), false, '5.0 has no -fps_mode');
  assert.equal(ffmpegNewEnough([4, 4]), false);
  assert.equal(ffmpegNewEnough([9, 0]), true);
  assert.equal(ffmpegNewEnough([0, 0]), false);
  assert.equal(ffmpegNewEnough(null), false, 'a build that says no version is not to be trusted');
});

test('a folder whose ffmpeg is there but too old is not usable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-ffmpeg-'));
  writeFileSync(join(dir, 'ffmpeg'), '');
  writeFileSync(join(dir, 'ffprobe'), '');
  /* the programs are there, so ffmpegIn says so ... */
  assert.equal(ffmpegIn(dir, 'linux'), true);
  /* ... but they cannot report a version, so they cannot export with: not usable */
  assert.equal(ffmpegUsable(dir, 'linux'), false);
});


test('async runtime discovery rejects a missing pair or a failed launch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-async-probe-'));
  assert.equal(await ffmpegUsableAsync(dir), false);
  // Deliberately non-executable fixtures. Do not attempt to run any user media.
  for (const bin of ['ffmpeg', 'ffprobe']) writeFileSync(join(dir, bin), '');
  assert.equal(await ffmpegUsableAsync(dir, 'linux'), false);
  assert.equal(await ffmpegOnPathAsync(dir), false);
});

test('async PATH probes agree with the CLI and let the main loop run', async () => {
  const path = process.env.PATH ?? '';
  const expected = ffmpegOnPath(path);
  let yielded = false;
  const pending = ffmpegOnPathAsync(path);
  queueMicrotask(() => { yielded = true; });
  assert.equal(await pending, expected);
  assert.equal(yielded, true);
});
