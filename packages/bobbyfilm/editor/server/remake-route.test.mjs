import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceKind, parseRemake, shotsFromSamples, sampleReference, detectSceneCuts, planRemakeTimeline, readRemake, remakeRoute } from './remake-route.mjs';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const doc = (over = {}) => ({
  sourceUrl: 'assets/reference.mp4', assets: ['assets/a.mp4', 'assets/b.mp4'], fps: 30, timeUnit: 's',
  shots: [
    { start: 0, end: 2.5, shotType: 'long', motion: 'steady', palette: ['#804020'], pace: 0.4 },
    { start: 2.5, end: 3, shotType: 'quick', motion: 'fast', palette: ['#204080'], pace: 2 },
  ], ...over,
});

function call(method, body, url = '/api/remake') {
  const chunks = [];
  const req = { method, url, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
  const res = {
    status: 0, payload: null,
    writeHead(status) { this.status = status; },
    end(text) { this.payload = text ? JSON.parse(text) : null; },
  };
  return { req, res, chunks };
}

test('source links and remake.json are validated without trusting unsafe paths', () => {
  assert.equal(sourceKind('https://example.com/ref.mp4'), 'link');
  assert.equal(sourceKind('assets/reference.mp4'), 'local');
  assert.equal(sourceKind('file:///C:/secret.mp4'), null);
  assert.equal(sourceKind('../outside.mp4'), null);
  assert.equal(sourceKind('C:\\secret.mp4'), null);
  const ok = parseRemake(doc());
  assert.equal(ok.ok, true);
  assert.equal(ok.shots.length, 2);
  assert.equal(ok.fps, 30);
  const ms = parseRemake(doc({ timeUnit: 'ms', shots: [{ start: 0, end: 1500, palette: ['#112233'] }] }));
  assert.equal(ms.shots[0].end, 1.5);
  assert.equal(parseRemake({ sourceUrl: 'https://example.com', assets: ['../x'], shots: [{ start: 5, end: 1 }] }).shots.length, 0);
  assert.equal(parseRemake({ sourceUrl: 'ftp://example.com' }).reason, 'BAD_SOURCE_URL');
});

test('0.5 s samples and cut points produce measured shot descriptions', () => {
  const samples = Array.from({ length: 10 }, (_, i) => ({ t: i / 2, luma: 0.4, sat: 0.5, hue: i < 5 ? 20 : 220, motion: i === 5 ? 0.3 : 0.02 }));
  const plan = shotsFromSamples(samples, [2.5]);
  assert.equal(plan.ok, true);
  assert.equal(plan.sampled, 10);
  assert.equal(plan.shots.length, 2);
  assert.equal(plan.shots[0].start, 0);
  assert.equal(plan.shots[0].end, 2.5);
  assert.equal(plan.shots[1].start, 2.5);
  assert.ok(plan.shots.every((s) => s.palette.every((c) => /^#[0-9a-f]{6}$/i.test(c))));
  assert.equal(plan.shots[1].pace, 0.4);
  assert.deepEqual(shotsFromSamples([]).shots, []);
});

test('timeline uses only project assets and never carries reference picture, sound or captions', () => {
  const parsed = parseRemake(doc());
  const plan = planRemakeTimeline(parsed, { assets: ['assets/mine1.mp4', 'assets/mine2.mp4', 'assets/mine3.mp4'], fps: 30 });
  assert.equal(plan.ok, true);
  assert.equal(plan.clips.length, 2);
  assert.deepEqual(plan.clips.map((c) => c.src), ['assets/mine1.mp4', 'assets/mine2.mp4']);
  assert.equal(plan.referenceMediaUsed, false);
  assert.equal(plan.audioFromReference, false);
  assert.equal(plan.captionsFromReference, false);
  assert.ok(Math.abs(plan.duration - 3) < 1e-6);
  assert.equal(planRemakeTimeline(parsed, { assets: [] }).reason, 'NO_PROJECT_ASSETS');
});

test('route persists remake.json and refuses a remote link without a downloaded file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-remake-'));
  try {
    const r1 = call('POST', doc());
    assert.equal(await remakeRoute(r1.req, r1.res, dir, 'remake'), true);
    assert.equal(r1.res.status, 200);
    const r2 = call('GET', undefined);
    assert.equal(await remakeRoute(r2.req, r2.res, dir, 'remake'), true);
    assert.equal(r2.res.payload.sourceUrl, 'assets/reference.mp4');
    assert.equal((await readRemake(dir)).shots.length, 2);
    const r3 = call('POST', { op: 'timeline', assets: ['assets/mine.mp4'] });
    assert.equal(await remakeRoute(r3.req, r3.res, dir, 'remake/timeline'), true);
    assert.equal(r3.res.payload.clips[0].src, 'assets/mine.mp4');
    const r4 = call('POST', { sourceUrl: 'https://example.com/private.mp4' });
    assert.equal(await remakeRoute(r4.req, r4.res, dir, 'remake/analyze'), true);
    assert.equal(r4.res.status, 422);
    assert.equal(r4.res.payload.reason, 'LINK_NOT_DOWNLOADED');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('reference and its duplicate copies are excluded before clips are chosen; grade and canvas travel with clips', () => {
  const parsed = parseRemake(doc({
    sourceUrl: 'assets/06_reference.mp4',
    shots: [
      { start: 0, end: 2, shotType: 'medium', motion: 'steady', palette: ['#804020'], pace: 0.5,
        composition: { centroid: [0.5, 0.4], dominant: 'center', zones: [0.1, 0.2, 0.1, 0.2, 0.6, 0.2, 0.1, 0.2, 0.1] },
        subtitleLayout: { bottomLuma: 0.2, bottomContrast: 0.05, safe: true, textColor: '#ffffff', outline: '2px rgba(0,0,0,0.65)' },
        grade: { ok: true, css: { '--fx-brightness': '102%', '--fx-contrast': '101%', '--fx-saturate': '103%', '--fx-hue': '0deg' }, eq: 'eq=brightness=0.01:contrast=1.01:saturation=1.03' } },
    ],
    grade: { ok: true, css: { '--fx-brightness': '100%', '--fx-contrast': '100%', '--fx-saturate': '100%', '--fx-hue': '0deg' }, eq: 'eq=brightness=0:contrast=1:saturation=1' },
  }));
  const plan = planRemakeTimeline(parsed, {
    assets: ['assets/06_reference.mp4', 'assets/copies/06_reference.mp4', 'assets/07.mp4', 'assets/08.mp4'],
    fps: 25, canvas: { w: 1080, h: 1920, fps: 25 },
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.excludedAssets, ['assets/06_reference.mp4', 'assets/copies/06_reference.mp4']);
  assert.equal(plan.referenceExcluded, true);
  assert.equal(plan.referenceMediaUsed, false);
  assert.deepEqual(plan.clips.map((c) => c.src), ['assets/07.mp4']);
  assert.equal(plan.fps, 25);
  assert.deepEqual(plan.canvas, { w: 1080, h: 1920, fps: 25 });
  assert.match(plan.clips[0].style, /--fx-brightness: 102%/);
  assert.equal(plan.clips[0].composition.dominant, 'center');
  assert.equal(plan.clips[0].subtitleLayout.safe, true);
  assert.equal(planRemakeTimeline(parsed, { assets: ['assets/06_reference.mp4'] }).reason, 'NO_PROJECT_ASSETS');
});

test('scene cuts are detected automatically from a real multi-shot video', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const ffmpeg = ffmpegBin();
  const dir = await mkdtemp(join(tmpdir(), 'bf-remake-cuts-'));
  try {
    const file = join(dir, 'three-shots.mp4');
    const run = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=red:s=160x90:r=10:d=1',
      '-f', 'lavfi', '-i', 'color=green:s=160x90:r=10:d=1',
      '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=10:d=1',
      '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]', file], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(run.stderr || 'ffmpeg failed');
    const sampled = sampleReference(file, ffmpeg);
    assert.equal(sampled.ok, true);
    assert.equal(sampled.samples[0].zones.length, 9);
    assert.ok(sampled.samples[0].bottomLuma >= 0);
    const cuts = detectSceneCuts(file, ffmpeg, sampled.samples);
    assert.ok(cuts.length >= 2, `expected at least 2 scene cuts, got ${JSON.stringify(cuts)}`);
    const shots = shotsFromSamples(sampled.samples, cuts);
    assert.ok(shots.shots.length >= 3, `expected at least 3 shots, got ${shots.shots.length}`);
    assert.ok(shots.shots.every((s) => s.grade && s.grade.eq && s.composition && s.subtitleLayout));
    assert.ok(shots.stats.luma > 0 && shots.grade.ok);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
