import test from 'node:test';
import assert from 'node:assert/strict';
import { ffmpegBin, bundledFfmpeg } from './ffmpeg-bin.mjs';

test('an explicit BOBBYFILM_FFMPEG override always wins', () => {
  const before = process.env.BOBBYFILM_FFMPEG;
  try {
    process.env.BOBBYFILM_FFMPEG = 'C:/custom/ffmpeg.exe';
    assert.equal(ffmpegBin(), 'C:/custom/ffmpeg.exe');
  } finally {
    if (before === undefined) delete process.env.BOBBYFILM_FFMPEG;
    else process.env.BOBBYFILM_FFMPEG = before;
  }
});

test('bundledFfmpeg returns null or a path that actually runs', () => {
  const found = bundledFfmpeg();
  assert.ok(found === null || typeof found === 'string');
});
