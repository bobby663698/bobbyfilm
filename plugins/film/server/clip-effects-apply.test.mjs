// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clipEffectsRoute, effectSpec, findClip, planClipEffectEdit, probeClip } from 'bobbyfilm/kernel/server/clip-effects-apply';
import { FILM_FILE, filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { editProjectFilm, revOf } from './film.mjs';
import { ffmpegBin } from 'bobbyfilm/kernel/server/ffmpeg-bin';

const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : 0;
const makeVideo = (file, hex, dur = 2) => {
  const run = spawnSync(ffmpegBin(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${hex}:s=160x90:d=${dur}:r=10`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
};
const sample = () => ({
  stage: { w: 640, h: 360 },
  tracks: [
    { clips: [
      { id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 1.5], speed: 1 },
      { id: 'b', src: 'assets/b.mp4', at: 1.5, time: [0, 1.5] },
    ] },
  ],
});
const ioOf = () => ({
  readFilm: async (/** @type {string} */ root) => {
    const text = readFileSync(join(root, FILM_FILE), 'utf8');
    return { text, rev: revOf(text), value: readFilmFile(text).value };
  },
  editFilm: editProjectFilm,
  revOf,
});
const post = async (/** @type {string} */ root, /** @type {any} */ body) => {
  const chunks = [];
  const req = { async *[Symbol.asyncIterator]() { chunks.push(Buffer.from(JSON.stringify(body))); yield Buffer.from(JSON.stringify(body)); } };
  /** @type {any} */
  const res = { status: 0, body: null, writeHead(s) { this.status = s; }, end(t) { this.body = JSON.parse(t); } };
  await clipEffectsRoute(req, res, root, body, ioOf());
  return { status: res.status, data: res.body };
};

test('clip-effects bakes real FFmpeg filters into ONE clip, preserves duration and restores exactly on disable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-clipfx-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    makeVideo(join(dir, 'assets', 'a.mp4'), '0x404040');
    makeVideo(join(dir, 'assets', 'b.mp4'), '0xC0C0C0');
    writeFileSync(join(dir, FILM_FILE), filmHtml(sample()));
    const before = readFileSync(join(dir, FILM_FILE), 'utf8');
    const r = await post(dir, { clipId: 'a', effects: { denoise: 3, deflicker: 5, motionBlur: 4, shutter: 0.5 } });
    assert.equal(r.data.ok, true, JSON.stringify(r.data));
    assert.equal(r.status, 200);
    assert.match(r.data.filter, /hqdn3d=/);
    assert.match(r.data.filter, /deflicker=mode=pm:size=5/);
    assert.match(r.data.filter, /tmix=frames=/);
    const derived = join(dir, r.data.derivedRel);
    assert.equal(existsSync(derived), true, 'derived clip file exists');
    const probed = probeClip(derived);
    assert.equal(probed.ok, true);
    assert.ok(Math.abs(probed.duration - 1.5) < 0.25, `baked duration ${probed.duration}`);
    const after = readFileSync(join(dir, FILM_FILE), 'utf8');
    const v = readFilmFile(after).value;
    assert.equal(findClip(v, 'a').clip.src, r.data.derivedRel);
    assert.equal(findClip(v, 'b').clip.src, 'assets/b.mp4', 'neighbour clip untouched');
    assert.equal(effectSpec(findClip(v, 'a').clip).originalSrc, 'assets/a.mp4');
    assert.equal(effectSpec(findClip(v, 'a').clip).enabled, true);
    assert.ok(!num(readFilmFile(after).value.tracks[0].clips[0].at));

    const off = await post(dir, { clipId: 'a', enabled: false, base: r.data.rev });
    assert.equal(off.data.ok, true, JSON.stringify(off.data));
    assert.equal(effectSpec(findClip(readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value, 'a').clip), null);
    assert.equal(findClip(readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value, 'a').clip.src, 'assets/a.mp4');
    assert.deepEqual(findClip(readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value, 'a').clip.time, [0, 1.5]);

    assert.equal(r.data.undo.text, before, 'undo snapshot holds the exact film text before the bake');
    assert.equal(r.data.undo.rev, revOf(before));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('clip-effects asks for real optical flow only when minterpolate exists and keeps the clip on the timeline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-clipfx-flow-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    makeVideo(join(dir, 'assets', 'a.mp4'), '0x404040', 2);
    makeVideo(join(dir, 'assets', 'b.mp4'), '0xC0C0C0', 2);
    writeFileSync(join(dir, FILM_FILE), filmHtml(sample()));
    const r = await post(dir, { clipId: 'a', effects: { opticalFlow: true, slowFactor: 0.5, fps: 10 } });
    assert.equal(r.data.ok, true, JSON.stringify(r.data));
    assert.equal(r.data.minterpolateAvailable, true);
    assert.equal(r.data.opticalFlowClaimed, true);
    assert.match(r.data.filter, /minterpolate=fps=20/);
    assert.equal(r.data.filter.split('minterpolate=').length - 1, 1, 'perform motion estimation once');
    assert.deepEqual(r.data.applied, ['opticalFlow']);
    assert.equal(r.data.chain.filter((/** @type {string} */ f) => f.startsWith('minterpolate=')).length, 1);
    assert.equal(r.data.consumed, 0.75, 'slow motion consumes half the source span');
    assert.equal(r.data.filmDuration, 1.5, 'film duration unchanged');
    const probed = probeClip(join(dir, r.data.derivedRel));
    assert.equal(probed.ok, true);
    assert.ok(Math.abs(probed.duration - 1.5) <= 1/30, `baked slow-motion duration ${probed.duration}`);
    const v = readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value;
    assert.ok(!num(findClip(v, 'a').clip.speed), 'speed normalised to default 1');
    assert.ok(!num(findClip(v, 'a').clip.at), 'start stays at 0');
    assert.equal(findClip(v, 'b').clip.at, 1.5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('clip-effects refuses locked tracks, non-video clips and stale edits without changing the film', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-clipfx-guard-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    makeVideo(join(dir, 'assets', 'a.mp4'), '0x404040');
    const locked = { tracks: [{ locked: true, clips: [{ id: 'a', src: 'assets/a.mp4', time: [0, 1] }] }] };
    writeFileSync(join(dir, FILM_FILE), filmHtml(locked));
    const before = readFileSync(join(dir, FILM_FILE), 'utf8');
    const r = await post(dir, { clipId: 'a', effects: { denoise: 3 } });
    assert.equal(r.data.ok, false);
    assert.equal(r.data.reason, 'TRACK_LOCKED');
    assert.equal(r.status, 400);
    assert.equal(readFileSync(join(dir, FILM_FILE), 'utf8'), before);
    const stale = await post(dir, { clipId: 'a', base: 'stale', effects: { denoise: 3 } });
    assert.equal(stale.data.reason, 'CONFLICT');
    assert.equal(stale.status, 409);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an unavailable flow filter produces a usable frame-blend plan without promising motion estimation', () => {
  const plan = planClipEffectEdit(sample(), {
    clipId: 'a', effects: { opticalFlow: true, slowFactor: 0.5, fps: 30, denoise: true },
  }, {
    ffmpeg: join(tmpdir(), 'bobbyfilm-no-such-filter-probe', 'ffmpeg'),
    probe: () => ({ ok: true, duration: 2, fps: 30 }),
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.opticalFlowClaimed, false);
  assert.deepEqual(plan.applied, ['denoise', 'frameBlend']);
  assert.deepEqual(plan.downgraded, ['opticalFlow-unavailable']);
  assert.match(plan.filter, /tblend=all_mode=average/);
  assert.doesNotMatch(plan.filter, /minterpolate/);
  assert.equal(plan.consumed, 0.75);
  assert.equal(plan.filmDuration, 1.5);
});
