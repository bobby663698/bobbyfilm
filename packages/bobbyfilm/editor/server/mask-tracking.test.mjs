import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from './ffmpeg-bin.mjs';
import { parseMaskPath, trackMask } from './mask-tracking.mjs';
import { hostAutocutRoute } from './host-autocut.mjs';

const t = () => ({ status: 200, body: null, setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); return this; } });

test('parseMaskPath accepts pen points and SVG paths, rejects degenerate masks', () => {
  const norm = parseMaskPath([{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.2 }, { x: 0.3, y: 0.5 }, { x: 0.1, y: 0.5 }]);
  assert.equal(norm.ok, true);
  assert.equal(norm.points.length, 4);
  assert.ok(Math.abs(norm.bbox.w - 0.2) < 1e-6);
  const svg = parseMaskPath('M 10 10 L 40 10 L 40 40 L 10 40 Z', 128, 72);
  assert.equal(svg.ok, true);
  assert.ok(Math.abs(svg.points[0].x - 10 / 128) < 1e-6);
  assert.equal(parseMaskPath([{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }]).ok, false);
});

test('trackMask follows real moving pixels, holds on occlusion and applies manual corrections', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-mask-'));
  try {
    const file = join(dir, 'moving.mp4');
    const run = spawnSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=256x144:r=10:d=3',
      '-vf', "format=gray,geq=lum='if(between(T,1.5,2.0),0,if(between(X,20+30*T,60+30*T)*between(Y,50,80),255,0))'",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.stderr);
    const path = [{ x: 0.08, y: 0.34 }, { x: 0.24, y: 0.34 }, { x: 0.24, y: 0.55 }, { x: 0.08, y: 0.55 }];
    const tracked = trackMask(file, { path, fps: 4, searchRadius: 20, keyframeSec: 0.5 });
    assert.equal(tracked.ok, true);
    assert.equal(tracked.frames, 12);
    assert.ok(tracked.states.at(-1).dx > tracked.states[0].dx + 10, `real motion followed: ${tracked.states[0].dx} -> ${tracked.states.at(-1).dx}`);
    assert.ok(tracked.keyframes.length >= 2 && tracked.keyframes.every((k) => Number.isFinite(k.t)));
    assert.equal(tracked.semanticSegmentation, false);
    assert.equal(tracked.exportExpression.exportReady, false);

    /* A real covered interval (1.5-2.0 s) is marked occluded and holds the last position instead of jumping. */
    const occluded = trackMask(file, { path, fps: 4, searchRadius: 20 });
    assert.equal(occluded.ok, true);
    assert.ok(occluded.summary.occludedFrames >= 1, JSON.stringify(occluded.summary));
    const held = occluded.states.filter((s) => s.occluded);
    assert.equal(new Set(held.map((s) => `${s.dx},${s.dy}`)).size, 1, 'occluded frames hold one position');

    /* Manual correction overrides the tracked position at its timecode and is marked editable. */
    const fixed = trackMask(file, { path, fps: 4, searchRadius: 20, manualFixes: [{ t: 0.5, dx: -7, dy: 3 }] });
    assert.equal(fixed.ok, true);
    assert.equal(fixed.states.find((s) => s.t === 0.5).dx, -7);
    assert.equal(fixed.states.find((s) => s.t === 0.5).manual, true);
    assert.equal(fixed.summary.manualFixes, 1);

    const res = t();
    await mkdir(join(dir, 'assets'), { recursive: true });
    const { copyFile } = await import('node:fs/promises');
    await copyFile(file, join(dir, 'assets', 'moving.mp4'));
    const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({
      stage: 'mask-track', input: { file: 'assets/moving.mp4', path, fps: 4 },
    })); } };
    assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
    assert.equal(res.status, 200);
    assert.equal(res.body.result.ok, true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
