// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioTracks, parseVolume, soundDetailFindings, checkSound, SOUND_RULE } from './sound-detail.mjs';

test('S1: audioTracks detects a missing track', () => {
  assert.equal(audioTracks({ streams: [{ codec_type: 'video' }] }).hasAudio, false);
  const ok = audioTracks({ streams: [{ codec_type: 'video' }, { codec_type: 'audio', channels: 2, sample_rate: 48000, codec_name: 'aac' }] });
  assert.equal(ok.hasAudio, true);
  assert.equal(ok.tracks[0].channels, 2);
});

test('S2: parseVolume reads mean and max dB', () => {
  const v = parseVolume('mean_volume: -18.3 dB\nmax_volume: -0.2 dB\n');
  assert.equal(v.meanDb, -18.3);
  assert.equal(v.maxDb, -0.2);
});

test('S3: findings flag missing track, clipping, a cut jump and tail silence', () => {
  const found = soundDetailFindings({
    hasAudio: false, maxDb: -0.2, meanDb: -18,
    jumps: [{ ms: 2000, deltaDb: -18 }],
    tailSilenceMs: 1500, durationMs: 6000,
  }, { hash: 'out' });
  const kinds = found.map((f) => f.kind);
  assert.ok(kinds.includes('sound-missing-track'));
  assert.ok(kinds.includes('sound-clipping'));
  assert.ok(kinds.includes('sound-cut'));
  assert.ok(kinds.includes('sound-tail-silence'));
  for (const f of found) {
    assert.equal(f.status, 'pending');
    assert.equal(f.space, 'sound');
    assert.equal(f.ruleVersion, SOUND_RULE);
    assert.equal(f.outputHash, 'out');
  }
});

test('S4: a small jump is not reported', () => {
  const found = soundDetailFindings({ hasAudio: true, maxDb: -12, jumps: [{ ms: 1000, deltaDb: 3 }] }, { hash: 'h' });
  assert.equal(found.some((f) => f.kind === 'sound-cut'), false);
});

test('S5: checkSound is injectable without ffmpeg', async () => {
  const found = await checkSound('x.mp4', {
    hash: 'h',
    probe: () => ({ hasAudio: true, tracks: [{ channels: 2 }], durationMs: 5000 }),
    volume: () => ({ meanDb: -20, maxDb: -6 }),
    jumps: () => [],
  });
  assert.equal(found.checked, true);
  assert.equal(found.findings.length, 0, 'a clean mix produces no findings');
});
