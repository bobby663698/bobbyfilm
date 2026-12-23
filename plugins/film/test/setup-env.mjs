// @ts-check
/**
 * Test bootstrap: put the bundled ffmpeg/ffprobe on PATH when the machine has none, so film server tests reproduce
 * the same renderer the installed app uses. Preload with `node --test --import ./plugins/film/test/setup-env.mjs`.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
  const candidates = [
    process.env.BOBBYFILM_FFMPEG_DIR,
    join(process.cwd(), 'resources/runtime/ffmpeg'),
    join(dirname(process.execPath), '..', 'resources/runtime/ffmpeg'),
    'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg',
  ].filter(Boolean);
  const found = candidates.find((dir) => existsSync(join(dir, 'ffmpeg.exe')) || existsSync(join(dir, 'ffmpeg')));
  if (found) process.env.PATH = `${found}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`;
}
