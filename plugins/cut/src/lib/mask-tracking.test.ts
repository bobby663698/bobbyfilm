import test from 'node:test';
import assert from 'node:assert/strict';
import { maskAtTime, simplifyPenPath, penPathSvg, trackMask, checkMaskFrames, type Mask } from './mask-tracking.ts';

const base: Mask = { shape: 'ellipse', x: 50, y: 50, w: 30, h: 30, rotate: 0, feather: 0, radius: 0, invert: false };

test('every mask field interpolates between keyframes and holds outside them', () => {
  const keys = [
    { t: 0, mask: { x: 10, y: 20, w: 20, h: 20, feather: 0 } },
    { t: 1000, mask: { x: 70, y: 60, w: 40, h: 40, feather: 20 } },
  ];
  const mid = maskAtTime(base, keys, 500);
  assert.equal(mid.x, 40);
  assert.equal(mid.y, 40);
  assert.equal(mid.w, 30);
  assert.equal(mid.feather, 10);
  assert.equal(maskAtTime(base, keys, -100).x, 10);
  assert.equal(maskAtTime(base, keys, 2000).x, 70);
});

test('pen path simplification keeps corners and produces a closed SVG path', () => {
  const pts = [{ x: 10, y: 10 }, { x: 11, y: 10.2 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 60 }];
  const simple = simplifyPenPath(pts, 0.6);
  assert.equal(simple.length, 4);
  assert.equal(penPathSvg(simple), 'M10.00 10.00 L60.00 10.00 L60.00 60.00 L10.00 60.00 Z');
});

test('tracking smooths samples, keeps manual offset and marks re-entry after a lost target', () => {
  const keys = trackMask(base, [
    { t: 0, x: 20, y: 30, confidence: 0.9 },
    { t: 100, x: 22, y: 30, confidence: 0.9 },
    { t: 200, x: 90, y: 30, confidence: 0.05 },
    { t: 300, x: 40, y: 40, confidence: 0.9 },
  ], { alpha: 0.5, offset: { x: 5, y: -3 } });
  assert.equal(keys.length, 3);
  assert.equal(keys[1]!.mask.x, 5 + 21); // 20 + (22-20)*0.5 + offset 5
  assert.equal(keys[1]!.mask.y, 27);
  assert.equal(keys[2]!.reentered, true);
});

test('frame check flags occlusion, crossing and leaving/re-entering the picture', () => {
  const checks = checkMaskFrames([
    { t: 0, mask: { x: 120, y: 50, w: 20, h: 20 } },
    { t: 1, mask: { x: 95, y: 50, w: 20, h: 20 } },
    { t: 2, mask: { x: 50, y: 50, w: 20, h: 20 } },
  ], { w: 1920, h: 1080 }, [0, 1, 2]);
  assert.equal(checks[0]!.outside, true);
  assert.equal(checks[1]!.occluded, true);
  assert.equal(checks[1]!.crossed, true);
  assert.equal(checks[2]!.reentered, true);
});
