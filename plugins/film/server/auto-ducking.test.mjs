// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoDuckingRoute, chooseDuckingTargets, mapSpeechToMusic, planAutoDucking } from './auto-ducking.mjs';
import { detectSpeech } from './voice-detect.mjs';
import { applyOps } from './ops.mjs';
import { clipVolumeKeys, FILM_FILE, filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { editProjectFilm } from './film.mjs';
import { revOf } from './film.mjs';

/** A real 16 kHz mono WAV with two loud 440 Hz bursts separated by digital silence. */
function speechLikeWav() {
  const rate = 16000, sec = 6, total = rate * sec;
  const pcm = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) {
    const t = i / rate;
    const speaking = (t >= 0.5 && t <= 1.8) || (t >= 2.5 && t <= 4.0);
    const sample = speaking ? Math.round(Math.sin(2 * Math.PI * 440 * t) * 16000) : 0;
    pcm.writeInt16LE(sample, i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

const sample = () => ({
  stage: { w: 640, h: 360 },
  tracks: [
    { clips: [
      { id: 'v', src: 'assets/voice.wav', at: 0, time: [0, 6] },
      { id: 'sfx', src: 'assets/sfx.wav', at: 6, time: [0, 1] },
    ] },
    { clips: [{ id: 'm', src: 'assets/bgm.mp3', at: 0, time: [0, 6] }] },
  ],
});

test('real FFmpeg speech detection maps onto the music clip only and leaves voice and SFX untouched', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-duck-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'voice.wav'), speechLikeWav());
    const detected = detectSpeech(join(dir, 'assets', 'voice.wav'), { noise: '-35dB', silenceDuration: 0.2 });
    assert.equal(detected.ok, true, detected.reason);
    assert.equal(detected.speechSpans.length, 2, 'two real speech bursts detected');
    const plan = planAutoDucking(sample(), detected, { musicLevel: -12 });
    assert.equal(plan.ok, true, plan.message);
    assert.equal(plan.musicClipId, 'm');
    assert.equal(plan.voiceClipId, 'v');
    assert.ok(plan.ops.length === 1 && plan.ops[0].edits.length === 1);
    assert.equal(plan.ops[0].edits[0].clip, 'm');
    assert.equal(plan.ops[0].edits[0].prop, 'volumeKeys');
    assert.ok(plan.duck < 0.3 && plan.duck > 0.2, '-12 dB duck factor');
    const next = applyOps(sample(), plan.ops);
    assert.ok(clipVolumeKeys(next.tracks[1].clips[0])?.length, 'music clip has real volume keys');
    assert.equal(next.tracks[0].clips[0].overrides, undefined, 'voice clip untouched');
    assert.equal(next.tracks[0].clips[1].overrides, undefined, 'SFX clip untouched');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('at and speed offsets are respected when mapping speech to the music clip', () => {
  const voice = { at: 2, time: [1, 5], speed: 2 };
  const music = { at: 0, time: [0, 10], speed: 1 };
  // voice file 1.5 s -> film 2 + (1.5-1)/2 = 2.25 s -> music file 2.25 s
  // voice file 2.5 s -> film 2 + (2.5-1)/2 = 2.75 s -> music file 2.75 s
  const mapped = mapSpeechToMusic(voice, music, [{ from: 1.5, to: 2.5 }]);
  assert.deepEqual(mapped, [{ from: 2.25, to: 2.75 }]);
});

test('manual volume keys, locked tracks and disabled ducking are protected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-duck-guard-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'voice.wav'), speechLikeWav());
    const detected = detectSpeech(join(dir, 'assets', 'voice.wav'));
    const manual = { ...sample(), tracks: sample().tracks.map((t, i) => ({
      ...t, clips: t.clips.map((c) => c.id === 'm' ? { ...c, overrides: [{ volume: [[0, 0.8], [6, 0.8]] }] } : c),
    })) };
    const blocked = planAutoDucking(manual, detected, {});
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'MANUAL_KEYS_PROTECTED');
    const forced = planAutoDucking(manual, detected, { force: true });
    assert.equal(forced.ok, true, 'explicit override allowed');
    const restored = planAutoDucking(manual, detected, { enabled: false });
    assert.equal(restored.ok, true);
    assert.equal(restored.restored, true);
    assert.equal(restored.ops[0].edits[0].value, null, 'disabled ducking removes auto keys');
    const locked = { ...sample(), tracks: sample().tracks.map((t, i) => i === 1 ? { ...t, locked: true } : t) };
    assert.equal(planAutoDucking(locked, detected, {}).reason, 'TRACK_LOCKED');
    assert.equal(planAutoDucking(sample(), { ok: false, reason: 'ENOENT' }, {}).reason, 'SPEECH_DETECT_FAILED');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('autoDuckingRoute writes real keys into bobbyfilm.html and returns a working undo snapshot', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-duck-route-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'voice.wav'), speechLikeWav());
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
      await autoDuckingRoute({}, res, dir, body, io);
      return answer;
    };
    const bad = await call({ base: 'stale' });
    assert.equal(bad.reason, 'CONFLICT');
    const ok = await call({ base: revOf(before), musicLevel: -12 });
    assert.equal(ok.ok, true, ok.message);
    assert.equal(ok.speechSpans.length, 2);
    assert.equal(ok.undo.rev, revOf(before));
    const after = readFileSync(join(dir, FILM_FILE), 'utf8');
    assert.notEqual(after, before);
    const v = /** @type {any} */ (readFilmFile(after).value);
    assert.ok(clipVolumeKeys(v.tracks[1].clips[0])?.length, 'music clip keys persisted');
    assert.equal(v.tracks[0].clips[0].overrides, undefined, 'voice still untouched');
    await assert.rejects(editProjectFilm(dir, revOf(before), ok.ops, { undo: true }), /changed in bobbyfilm\.html/);
    const restore = await call({ base: revOf(after), enabled: false });
    assert.equal(restore.ok, true);
    assert.equal(restore.restored, true);
    assert.equal(clipVolumeKeys(/** @type {any} */ (readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value).tracks[1].clips[0]), null, 'disabled restores original curve');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('chooseDuckingTargets only selects sound clips and never the same instance for voice and music', () => {
  const { voice, music } = chooseDuckingTargets(sample());
  assert.equal(voice?.id, 'v');
  assert.equal(music?.id, 'm');
  assert.equal(chooseDuckingTargets(sample(), { voiceClipId: 'm' }).music?.id, 'v');
});
