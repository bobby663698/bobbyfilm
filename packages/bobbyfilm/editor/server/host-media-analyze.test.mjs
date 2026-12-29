import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from './ffmpeg-bin.mjs';
import { measurePicture, measureAudio, scanDelivery, fingerprintDistance } from './host-media-analyze.mjs';
import { hostAutocutRoute } from './host-autocut.mjs';

const t = () => ({ status: 200, body: null, setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); return this; } });

test('measurePicture detects real overexposure, underexposure, cast, cuts and repeated shots', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-picture-'));
  try {
    const file = join(dir, 'kinds.mp4');
    const run = spawnSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=white:s=160x90:r=4:d=1',
      '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=4:d=1',
      '-f', 'lavfi', '-i', 'color=c=0xC05030:s=160x90:r=4:d=1',
      '-f', 'lavfi', '-i', 'color=c=white:s=160x90:r=4:d=1',
      '-filter_complex', '[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file],
      { encoding: 'utf8', timeout: 120000 });
    if (run.status !== 0) throw new Error(run.stderr || 'ffmpeg failed');
    const m = measurePicture(file);
    assert.equal(m.ok, true);
    assert.equal(m.frames, 8);
    assert.ok(m.issues.some((i) => i.kind === 'overexposed'), JSON.stringify(m.issues));
    assert.ok(m.issues.some((i) => i.kind === 'underexposed'));
    assert.ok(m.issues.some((i) => i.kind === 'red_yellow_cast'));
    assert.ok(m.issues.some((i) => i.kind === 'abrupt_cut'));
    assert.ok(m.issues.some((i) => i.kind === 'duplicate_shot'));
    assert.ok(m.issues.every((i) => Number.isFinite(i.atSec)), 'every program finding is timecoded');
    assert.equal(fingerprintDistance('0'.repeat(64), '1'.repeat(64)), 64);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('measureAudio detects real speech and a silent tail without claiming subjective listening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-audio-'));
  try {
    const file = join(dir, 'voice.wav');
    const run = spawnSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=f=440:d=4.5,volume=0.3,apad=pad_dur=1.5', '-ac', '1', '-ar', '16000', file],
      { encoding: 'utf8', timeout: 120000 });
    if (run.status !== 0) throw new Error(run.stderr || 'ffmpeg failed');
    const m = measureAudio(file);
    assert.equal(m.ok, true);
    assert.ok(m.speechSpans.length >= 1);
    assert.ok(m.silences.length >= 1);
    assert.equal(m.silentTail, true);
    assert.ok(m.issues.some((i) => i.kind === 'silent_tail'));
    assert.ok(m.unrunChecks.includes('subjective-listen'));
    assert.equal(measureAudio(join(dir, 'missing.wav')).ok, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('delivery scan locates real picture/audio/caption issues and keeps subjective checks pending', () => {
  const scan = scanDelivery({
    file: 'assets/a.mp4',
    picture: { issues: [{ kind: 'overexposed', atSec: 1.5, note: '过曝' }] },
    audio: { issues: [{ kind: 'silent_tail', atSec: 8, endSec: 10, note: '无声结尾' }] },
    cues: [
      { start: 0, end: 2, text: '你好' },
      { start: 2, end: 2.9, text: '你好' },
      { start: 2.9, end: 4, text: '' },
      { start: 4, end: 5, text: '这是重叠' },
      { start: 4.5, end: 4.3, text: '时间错位' },
    ],
  });
  assert.equal(scan.ok, true);
  const kinds = scan.findings.map((f) => f.kind);
  assert.ok(kinds.includes('overexposed') && kinds.includes('silent_tail'));
  assert.ok(kinds.includes('caption_empty') && kinds.includes('caption_duplicate'));
  assert.ok(kinds.includes('caption_overlap') && kinds.includes('caption_timing'));
  assert.ok(scan.findings.every((f) => f.evidence === 'program' || f.evidence === 'frame-sample'));
  assert.ok(scan.unrunChecks.includes('连续观看') && scan.unrunChecks.includes('主观听音'));
  assert.equal(scan.pending, scan.findings.length + scan.unrunChecks.length);
});

test('host-autocut route measures real project media for picture, audio and delivery stages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-host-measure-'));
  try {
    await mkdir(join(dir, 'assets'), { recursive: true });
    const video = join(dir, 'assets', 'clip.mp4');
    const gen = spawnSync(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=white:s=160x90:r=4:d=2',
      '-f', 'lavfi', '-i', 'sine=f=440:d=2,volume=0.3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video],
      { encoding: 'utf8', timeout: 120000 });
    if (gen.status !== 0) throw new Error(gen.stderr || 'ffmpeg failed');
    const post = async (stage, input) => {
      const res = t();
      const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ stage, input })); } };
      assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.result;
    };
    const pic = await post('picture-measure', { file: 'assets/clip.mp4' });
    assert.equal(pic.ok, true);
    assert.ok(pic.lookSuggestion.adjust.exposure < 0);
    assert.equal(pic.writtenToFilm, false);

    const aud = await post('audio-measure', { file: 'assets/clip.mp4' });
    assert.equal(aud.ok, true);
    assert.ok(aud.audioSuggestion.music.duckingKeys.length >= 2);
    assert.equal(aud.writtenToFilm, false);

    const delivery = await post('delivery-scan', { file: 'assets/clip.mp4' });
    assert.equal(delivery.ok, true);
    assert.ok(delivery.unrunChecks.includes('主观听音'));
    await writeFile(join(dir, 'captions.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n你好\n\n00:00:00.800 --> 00:00:02.000\n你好\n', 'utf8');
    const withCues = await post('delivery-scan', { file: 'assets/clip.mp4', skipPicture: true, skipAudio: true, captionPath: 'captions.vtt' });
    assert.ok(withCues.findings.some((f) => f.kind === 'caption_overlap' || f.kind === 'caption_duplicate'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
