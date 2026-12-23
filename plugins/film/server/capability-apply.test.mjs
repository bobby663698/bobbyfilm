// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APPLYABLE, clipsOf, planApply } from './capability-apply.mjs';
import { applyOps } from './ops.mjs';
import { FILM_FILE, filmHtml, readFilm } from '../lib/film-doc.mjs';
import { editProjectFilm } from './film.mjs';
import { names as capabilityNames } from './capability-bridge.mjs';

const sample = () => ({
  stage: { w: 640, h: 360 },
  tracks: [
    { clips: [
      { id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 5] },
      { id: 'b', src: 'assets/b.mp4', at: 5, time: [0, 5] },
    ] },
    { clips: [{ id: 'm', src: 'assets/m.mp3', at: 0, time: [0, 10] }] },
  ],
});

test('the twelve applyable names are all real capabilities, and the rest stay preview-only', () => {
  const all = capabilityNames();
  for (const n of APPLYABLE) assert.ok(all.includes(n), n);
  assert.equal(APPLYABLE.length, 12);
  const value = sample();
  for (const n of all.filter((x) => !APPLYABLE.includes(x))) {
    assert.throws(() => planApply(value, n, { clipId: 'a' }), /判定演示/, n);
  }
  assert.equal(clipsOf(value).length, 3);
});

test('each of the twelve appliers produces real ops that applyOps and readFilm accept', () => {
  const cases = [
    ['edit.trimMove', { clipId: 'a', edge: 'end', deltaMs: 1000 }],
    ['edit.trimMove', { clipId: 'a', edge: 'roll', deltaMs: 500 }],
    ['edit.speedCurve', { clipId: 'a', speed: 1.5 }],
    ['edit.transition', { clipId: 'a', requestedMs: 600, align: 'center' }],
    ['anim.easingPreset', { clipId: 'a', preset: 'in', clipMs: 1000 }],
    ['anim.keyframes', { clipId: 'a', keys: [{ t: 0, prop: 'opacity', v: 0 }, { t: 1, prop: 'opacity', v: 1 }] }],
    ['audio.ducking', { clipId: 'm', speechSpans: [{ from: 1, to: 3 }], musicLevel: -12 }],
    ['color.adjust', { clipId: 'a', adjust: { brightness: 0.1, contrast: 0.2, hue: 30 } }],
    ['mask.path', { clipId: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }],
    ['anim.curve', { clipId: 'a', from: 0, to: 1, t: 0.5, ease: 'ease-in-out' }],
    ['anim.spatialPath', { clipId: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
    ['anim.motionBlur', { clipId: 'a', moving: true, shutter: 0.5, samples: 2 }],
    ['audio.dynamics', { clipId: 'm', level: 0, threshold: -20, ratio: 3 }],
  ];
  for (const [name, input] of cases) {
    const ops = planApply(sample(), name, input);
    assert.ok(ops.length, name);
    const next = applyOps(sample(), ops);
    assert.ok(readFilm(next).doc, name);
  }
  const ducked = applyOps(sample(), planApply(sample(), 'audio.ducking', { clipId: 'm', speechSpans: [{ from: 1, to: 3 }], musicLevel: -12 }));
  assert.ok(ducked.tracks[1].clips[0].overrides, 'ducking writes a real volume envelope');
  const trims = applyOps(sample(), planApply(sample(), 'edit.trimMove', { clipId: 'a', edge: 'end', deltaMs: 1000 }));
  assert.deepEqual(trims.tracks[0].clips[0].time, [0, 6]);

  const look = applyOps(sample(), planApply(sample(), 'color.adjust', { clipId: 'a', adjust: { brightness: 0.1, contrast: 0.2, hue: 30 } }));
  assert.match(String(look.tracks[0].clips[0].style), /--fx-brightness: 110%/, 'color.adjust writes the engine effect variable');
  assert.match(String(look.tracks[0].clips[0].style), /--fx-contrast: 120%/);
  assert.match(String(look.tracks[0].clips[0].style), /--fx-hue: 30deg/);

  const mask = applyOps(sample(), planApply(sample(), 'mask.path', { clipId: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }));
  assert.match(String(mask.tracks[0].clips[0].style), /clip-path: polygon\(0% 0%, 100% 0%, 100% 100%\)/, 'mask.path writes a real clip-path');

  const curve = applyOps(sample(), planApply(sample(), 'anim.curve', { clipId: 'a', from: 0, to: 1, t: 0.5, ease: 'ease-in-out' }));
  assert.ok(curve.keyframes && Object.keys(curve.keyframes).length, 'anim.curve writes real @keyframes');

  const path = applyOps(sample(), planApply(sample(), 'anim.spatialPath', { clipId: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }));
  assert.ok(path.keyframes && Object.keys(path.keyframes).length, 'anim.spatialPath writes real motion @keyframes');

  const blur = applyOps(sample(), planApply(sample(), 'anim.motionBlur', { clipId: 'a', shutter: 0.5, samples: 2 }));
  assert.match(String(blur.tracks[0].clips[0].style), /--fx-blur: 4px/);

  const dyn = applyOps(sample(), planApply(sample(), 'audio.dynamics', { clipId: 'm', level: 0, threshold: -20, ratio: 3 }));
  assert.ok(dyn.tracks[1].clips[0].overrides, 'audio.dynamics writes a real volume envelope');
});

test('editProjectFilm writes the planned edit as one undo step and refuses a stale base', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-cap-apply-'));
  try {
    const film = filmHtml(sample());
    writeFileSync(join(dir, FILM_FILE), film);
    const before = readFileSync(join(dir, FILM_FILE), 'utf8');
    const first = await editProjectFilm(dir, null, planApply(sample(), 'edit.speedCurve', { clipId: 'a', speed: 2 }), { undo: true });
    assert.ok(first.text.includes('speed="2"'), 'speed really written to bobbyfilm.html');
    await assert.rejects(editProjectFilm(dir, before.match(/rev="([^"]+)"/)?.[1] ?? 'stale', planApply(sample(), 'edit.speedCurve', { clipId: 'a', speed: 3 }), { undo: true }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
