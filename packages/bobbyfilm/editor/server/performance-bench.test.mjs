import test from 'node:test';
import assert from 'node:assert/strict';
import { hardwareProfile, adaptiveConcurrency, measureLaunch, measureSeek, cleanupResources } from './performance-bench.mjs';

test('hardware decoding falls back honestly when ffmpeg lists no accelerator', () => {
  assert.equal(hardwareProfile('Enabled hardware accelerators:\nd3d11va\nqsv', { windows: true }).path, 'd3d11va');
  assert.equal(hardwareProfile('Enabled hardware accelerators:\n', { windows: true }).fallback, true);
  assert.equal(hardwareProfile('videotoolbox', { windows: false }).path, 'videotoolbox');
});

test('concurrency follows available memory with a bounded range', () => {
  const GB = 1 << 30;
  assert.equal(adaptiveConcurrency(1 * GB, 16 * GB, { max: 4 }), 1);
  assert.equal(adaptiveConcurrency(8 * GB, 16 * GB, { max: 4 }), 4);
  assert.equal(adaptiveConcurrency(2 * GB, 16 * GB, { max: 4, heavy: true }), 1);
});

test('launch timing distinguishes a visible window from an interactive one and always closes', async () => {
  let closed = false;
  const report = await measureLaunch({
    start: () => ({
      onVisible: new Promise((done) => setTimeout(done, 10)),
      onInteractive: new Promise((done) => setTimeout(done, 25)),
      close: () => { closed = true; },
    }),
  });
  assert.equal(report.ok, true);
  assert.ok(report.visibleMs <= report.interactiveMs);
  assert.equal(closed, true);
  const failed = await measureLaunch({ start: () => ({ onVisible: new Promise(() => {}), onInteractive: new Promise(() => {}), close: () => {} }), timeoutMs: 30 });
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /timed out/);
});

test('seek measurement records each position, reports failures and peak RSS', async () => {
  const ok = await measureSeek({ file: '4k.mp4', positionsMs: [0, 1000, 2000], frame: async () => null });
  assert.equal(ok.ok, true);
  assert.equal(ok.positions.length, 3);
  assert.ok(ok.peakRssMb > 0);
  const bad = await measureSeek({ file: '4k.mp4', positionsMs: [0, 5000], frame: async (_f, ms) => { if (ms > 1000) throw new Error('seek failed'); } });
  assert.equal(bad.ok, false);
  assert.match(bad.positions[1].reason, /seek failed/);
  const cleaned = await cleanupResources({ close: [() => {}], timers: [setTimeout(() => {}, 10000)] });
  assert.equal(cleaned.ok, true);
});
