// @ts-check
/**
 * Regression: an Editor utility process can inherit a PATH without the installer's runtime folder. Media probing
 * must still use the ffmpeg/ffprobe bundled with the app, never a bare name from PATH.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ffmpegBin, bundledFfmpeg } from './ffmpeg-bin.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const probeScript = `
  import { probe, waveform } from ${JSON.stringify(new URL('./derived.mjs', import.meta.url).href)};
  const result = await probe(process.argv[2], process.argv[3]);
  process.stdout.write(JSON.stringify({ ...result, wave: await waveform(process.argv[2], process.argv[3]) }));
`;

test('probe and waveform work when the Editor process has no ffmpeg on its PATH', async (t) => {
  const bundled = bundledFfmpeg();
  if (!bundled) return t.skip('No bundled ffmpeg to exercise');
  const dir = mkdtempSync(join(tmpdir(), 'bobbyfilm-probe-path-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  const ffmpeg = ffmpegBin();

  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '0.4', '-pix_fmt', 'yuv420p', join(dir, 'assets', 'sample.mp4')], { windowsHide: true });
  writeFileSync(join(dir, 'run.mjs'), probeScript);
  const out = execFileSync(process.execPath, [join(dir, 'run.mjs'), dir, 'assets/sample.mp4'], {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
    /* BOBBYFILM_FFMPEG_DIR stands in for the packaged `process.resourcesPath/runtime/ffmpeg` of an installed Editor. */
    env: { PATH: '', BOBBYFILM_FFMPEG_DIR: dirname(bundled), SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', TEMP: dir, TMP: dir },
  });
  const facts = JSON.parse(out);
  assert.equal(facts.width, 64);
  assert.equal(facts.height, 64);
  assert.ok(facts.duration > 0);
  assert.equal(facts.audio, true);
  assert.ok(Math.abs(facts.wave.duration - 0.4) < 0.05);
  assert.ok(facts.wave.peaks.length >= 16 && Math.max(...facts.wave.peaks) > 0);
});
