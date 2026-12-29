import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from './ffmpeg-bin.mjs';
import { planFilmSplit, applyFilmSplit, undoFilmSplit } from './film-split.mjs';
import { hostAutocutRoute } from './host-autocut.mjs';

const t = () => ({ status: 200, body: null, setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); return this; } });

test('planFilmSplit splits one timed video at real cut points, preserves duration and captions', () => {
  const film = '<!doctype html><html><body><section>\n'
    + '  <video id="v1" src="assets/a.mp4#t=0,10" at="2" speed="1"></video>\n'
    + '</section><track kind="captions" src="captions/a.vtt"></body></html>\n';
  const planned = planFilmSplit(film, [4, 7]);
  assert.equal(planned.ok, true);
  assert.equal(planned.changed, true);
  assert.equal(planned.segments.length, 3);
  assert.deepEqual(planned.segments, [
    { from: 0, to: 2, at: 2 },
    { from: 2, to: 5, at: 4 },
    { from: 5, to: 10, at: 7 },
  ]);
  assert.match(planned.html, /#t=0,2/);
  assert.match(planned.html, /#t=2,5/);
  assert.match(planned.html, /#t=5,10/);
  assert.match(planned.html, /<track kind="captions" src="captions\/a.vtt">/);
  assert.equal(planFilmSplit(film, [99]).changed, false);
});

test('analysis-cut detects real scene cuts, applies editable splits and undoes exactly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-split-'));
  try {
    await mkdir(join(dir, 'assets'), { recursive: true });
    const video = join(dir, 'assets', 'scenes.mp4');
    const run = spawnSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1',
      '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video],
      { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.stderr);
    const film = '<!doctype html><html><body><section>\n'
      + '  <video id="v1" src="assets/scenes.mp4#t=0,2" at="0"></video>\n'
      + '</section><track kind="captions" src="captions/a.vtt"></body></html>\n';
    await writeFile(join(dir, 'bobbyfilm.html'), film, 'utf8');

    const post = async (body) => {
      const res = t();
      const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
      assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.result;
    };
    const preview = await post({ stage: 'analysis-cut', input: { file: 'assets/scenes.mp4', mode: 'scenes' } });
    assert.equal(preview.ok, true);
    assert.ok(preview.detected.cuts.some((c) => c > 0.8 && c < 1.2), JSON.stringify(preview.detected.cuts));
    assert.equal(preview.changed, true);

    const applied = await post({ stage: 'analysis-cut', input: { file: 'assets/scenes.mp4', mode: 'scenes', apply: true } });
    assert.equal(applied.ok, true);
    assert.equal(applied.applied, true);
    assert.equal(applied.segments.length, 2);
    const edited = await readFile(join(dir, 'bobbyfilm.html'), 'utf8');
    assert.match(edited, /#t=0,1/);
    assert.match(edited, /#t=1,2/);

    /* Manually adjusted cut points are accepted without re-running detection. */
    const manual = await applyFilmSplit(dir, [0.5, 1.5]);
    assert.equal(manual.ok, true);
    assert.equal(manual.segments.length, 3);
    const undone = await post({ stage: 'analysis-cut', input: { undo: true } });
    assert.equal(undone.ok, true);
    assert.equal(await readFile(join(dir, 'bobbyfilm.html'), 'utf8'), film);
    assert.equal((await undoFilmSplit(dir)).restored, true);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }); }
});
