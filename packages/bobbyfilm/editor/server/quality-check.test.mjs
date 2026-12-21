// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameStats, downsample, qualityFindings, checkQuality, QUALITY_RULE } from './quality-check.mjs';

const gray = (w, h, fn) => { const g = new Uint8Array(w * h); for (let i = 0; i < w * h; i += 1) g[i] = fn(i % w, Math.floor(i / w)); return g; };

test('Q1: a flat frame is blurry; a noisy frame is sharp', () => {
  const flat = frameStats(gray(64, 36, () => 128), 64, 36);
  const noise = frameStats(gray(64, 36, (x, y) => (x * 37 + y * 91) % 256), 64, 36);
  assert.ok(flat.laplacian < 1, 'flat frame has ~zero laplacian variance');
  assert.ok(noise.laplacian > flat.laplacian, 'detailed frame has higher variance');
});

test('Q2: overexposure counts only near-white pixels', () => {
  const bright = frameStats(gray(64, 36, () => 253), 64, 36);
  const dark = frameStats(gray(64, 36, () => 40), 64, 36);
  assert.equal(bright.overexposed, 1);
  assert.equal(dark.overexposed, 0);
});

test('Q3: downsample keeps dimensions normalized', () => {
  const small = downsample(gray(9, 8, (x) => x * 28), 9, 8);
  assert.equal(small.length, 64 * 36);
});

test('Q4: findings flag blur, overexposure and a mean jump between frames', () => {
  const frames = [
    { ms: 0, ...grayFrame(128) },
    { ms: 1000, ...grayFrame(128) },
    { ms: 2000, ...grayFrame(255) },
  ];
  const found = qualityFindings(frames, { hash: 'abc' });
  assert.ok(found.some((f) => f.kind === 'quality-blur'), 'flat frames are flagged blurry');
  assert.ok(found.some((f) => f.kind === 'quality-overexposed'), 'white frame is flagged overexposed');
  assert.ok(found.some((f) => f.kind === 'quality-shake'), 'mean jump is flagged');
  for (const f of found) {
    assert.equal(f.status, 'pending');
    assert.equal(f.ruleVersion, QUALITY_RULE);
    assert.equal(f.outputHash, 'abc');
  }
});

test('Q5: checkQuality is injectable (no ffmpeg needed) and reports checked=false with no frames', async () => {
  const captured = [];
  const read = async (file, opts) => { captured.push({ file, times: opts.times }); return [{ ms: 0, ...grayFrame(128) }]; };
  const ok = await checkQuality('a.mp4', { hash: 'h', times: [0, 1], read });
  assert.equal(ok.checked, true);
  assert.deepEqual(captured[0].times, [0, 1]);
  const empty = await checkQuality('a.mp4', { hash: 'h', read: async () => [] });
  assert.equal(empty.checked, false);
  assert.equal(empty.findings.length, 0);
});

/** @param {number} value */
function grayFrame(value) {
  const g = gray(64, 36, () => value);
  return { gray: g, w: 64, h: 36 };
}
