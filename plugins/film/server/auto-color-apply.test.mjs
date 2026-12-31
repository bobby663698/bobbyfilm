// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoColorRoute, measureColor, planAutoColorApply, pictureClips } from './auto-color-apply.mjs';
import { FILM_FILE, filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { editProjectFilm, revOf } from './film.mjs';
import { ffmpegBin } from 'bobbyfilm/kernel/server/ffmpeg-bin';

const makeVideo = (file, hex) => {
  const run = spawnSync(ffmpegBin(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${hex}:s=160x90:d=1:r=5`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
};
const makeStill = (file, hex) => {
  const run = spawnSync(ffmpegBin(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${hex}:s=160x90:d=1`,
    '-frames:v', '1', file], { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
};

const sample = () => ({
  stage: { w: 640, h: 360 },
  tracks: [
    { clips: [
      { id: 'v', src: 'assets/dark.mp4', at: 0, time: [0, 1] },
      { id: 'w', src: 'assets/bright.mp4', at: 1, time: [0, 1] },
    ] },
    { clips: [{ id: 'm', src: 'assets/bgm.mp3', at: 0, time: [0, 2] }] },
  ],
});

test('measureColor samples real RGB frames of videos and stills, never inventing statistics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-color-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    makeVideo(join(dir, 'assets', 'dark.mp4'), '0x303030');
    makeVideo(join(dir, 'assets', 'bright.mp4'), '0xE0E0E0');
    makeStill(join(dir, 'assets', 'ref.png'), '0x909090');
    const dark = measureColor(join(dir, 'assets', 'dark.mp4'));
    const bright = measureColor(join(dir, 'assets', 'bright.mp4'));
    const ref = measureColor(join(dir, 'assets', 'ref.png'));
    assert.equal(dark.ok, true, dark.reason);
    assert.equal(bright.ok, true, bright.reason);
    assert.equal(ref.ok, true, ref.reason);
    assert.ok(bright.stats.luma - dark.stats.luma > 0.5, `bright ${bright.stats.luma} vs dark ${dark.stats.luma}`);
    assert.equal(dark.sampled, 2);
    assert.equal(ref.sampled, 1);
    const bad = measureColor(join(dir, 'assets', 'missing.mp4'));
    assert.equal(bad.ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('autoColorRoute writes real measured grades to selected clips, protects sound and undo restores', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-color-route-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    makeVideo(join(dir, 'assets', 'dark.mp4'), '0x303030');
    makeVideo(join(dir, 'assets', 'bright.mp4'), '0xE0E0E0');
    makeStill(join(dir, 'assets', 'ref.png'), '0x909090');
    writeFileSync(join(dir, FILM_FILE), filmHtml(sample()));
    const before = readFileSync(join(dir, FILM_FILE), 'utf8');
    const io = {
      readFilm: async (/** @type {string} */ root) => {
        const text = readFileSync(join(root, FILM_FILE), 'utf8');
        return { text, rev: revOf(text), value: readFilmFile(text).value };
      },
      editFilm: editProjectFilm,
      revOf,
    };
    const call = async (/** @type {any} */ body) => {
      let answer = null;
      const res = { writeHead() {}, end(buf) { answer = JSON.parse(String(buf)); } };
      await autoColorRoute({}, res, dir, body, io);
      return answer;
    };
    assert.equal((await call({ base: 'stale', clipIds: ['v'] })).reason, 'CONFLICT');
    const onlyV = await call({ base: revOf(before), clipIds: ['v', 'm'] });
    assert.equal(onlyV.affected.length, 1, 'sound clip excluded');
    const afterFirst = readFileSync(join(dir, FILM_FILE), 'utf8');
    const ok = await call({
      base: revOf(afterFirst), clipIds: ['v', 'w'], referencePath: 'assets/ref.png',
      preset: { '--fx-contrast': '108%' }, logWheels: { shadows: [0.1, 0, 0], midtones: [0, 0.05, 0], highlights: [0, 0, -0.05] },
    });
    assert.equal(ok.ok, true, ok.message);
    assert.equal(ok.samples.length, 2);
    assert.ok(ok.reference.stats.luma > 0.4 && ok.reference.stats.luma < 0.7, 'still reference really sampled');
    assert.equal(ok.css['--fx-contrast'], '108%', 'custom preset applied');
    assert.match(ok.wheelFilter, /^colorbalance=/);
    assert.equal(ok.undo.rev, revOf(afterFirst));
    const after = readFileSync(join(dir, FILM_FILE), 'utf8');
    const v = /** @type {any} */ (readFilmFile(after).value);
    assert.match(String(v.tracks[0].clips[0].style), /--fx-brightness:/);
    assert.match(String(v.tracks[0].clips[1].style), /--fx-brightness:/);
    assert.equal(v.tracks[1].clips[0].style, undefined, 'music track untouched');
    const badRef = await call({ base: revOf(after), clipIds: ['v'], referencePath: 'assets/missing.png' });
    assert.equal(badRef.reason, 'REFERENCE_FAILED');
    assert.equal(readFileSync(join(dir, FILM_FILE), 'utf8'), after, 'failed reference never writes the film');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('planAutoColorApply protects locked tracks and requires a real selection', () => {
  const v = sample();
  assert.equal(planAutoColorApply(v, {}).reason, 'NO_CLIPS');
  assert.equal(pictureClips(v).length, 2);
  const locked = { ...v, tracks: v.tracks.map((t, i) => i === 0 ? { ...t, locked: true } : t) };
  assert.equal(planAutoColorApply(locked, { clipIds: ['v'] }).reason, 'TRACK_LOCKED');
});

test('automatic color enables the four rendered filters without losing an animated effect or adding duplicates', () => {
  const film = sample();
  const chain = 'blur(var(--fx-blur, 0px)) sepia(20%)';
  film.tracks[0].clips[0].style = 'animation: v--blur 1s linear both; --fx-blur: 3px; filter: ' + chain;
  const grade = value => planAutoColorApply(value, { all: true, preset: { '--fx-brightness': '112%' } });
  const first = grade(film);
  assert.ok(first.ok);
  const [v,w] = first.ops[0].edits;
  for (const edit of [v,w]) {
    assert.match(edit.value, /--fx-brightness: 112%/);
    for (const key of ['brightness', 'contrast', 'saturate', 'hue']) {
      assert.equal(edit.value.split('var(--fx-' + key + ',').length, 2, key);
    }
  }
  assert.ok(v.value.includes('filter: ' + chain + ' brightness('));
  assert.ok(v.value.includes('animation: v--blur 1s linear both; --fx-blur: 3px'));
  film.tracks[0].clips[0].style = v.value;
  film.tracks[0].clips[1].style = w.value;
  assert.deepEqual(grade(film).ops, first.ops);
});
