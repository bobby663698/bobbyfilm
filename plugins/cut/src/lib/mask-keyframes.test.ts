import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MASK_KEYFRAMES_ATTR, maskAtCssKey, maskCssKey, maskKeyframeAttrs, maskKeyframesFromTrack, putMaskKeyframe, readMaskKeyframes, removeMaskKeyframe, writeMaskKeyframes, type KeyframeElement } from './mask-keyframes.ts';
import type { Mask } from './clip-mask.ts';

const el = (attrs: Record<string, string> = {}): KeyframeElement => {
  const map = { ...attrs };
  return {
    getAttribute: (n) => map[n] ?? null,
    setAttribute: (n, v) => { map[n] = v; },
    removeAttribute: (n) => { delete map[n]; },
  };
};
const base: Mask = { shape: 'rect', x: 30, y: 40, w: 40, h: 30, rotate: 0, feather: 0, radius: 0, invert: false };
const box = { w: 1080, h: 1920 };

test('keyframes are saved as plain CSS on the element and survive a reload', () => {
  const node = el();
  const a = maskCssKey(0, base, box)!;
  const b = maskCssKey(2, { ...base, x: 70 }, box)!;
  assert.ok(a.maskImage.includes('linear-gradient'));
  writeMaskKeyframes(node, [b, a]);
  assert.deepEqual(readMaskKeyframes(node).map((k) => k.t), [0, 2]);
  assert.equal(node.getAttribute(MASK_KEYFRAMES_ATTR)?.includes('"keys"'), true);
  const malformed = el({ [MASK_KEYFRAMES_ATTR]: '{broken' });
  assert.deepEqual(readMaskKeyframes(malformed), []);
});

test('put/update/remove keyframe at a time keeps one keyframe per point and never empties silently', () => {
  const node = el();
  putMaskKeyframe(node, 0, base, box);
  putMaskKeyframe(node, 1, { ...base, x: 50 }, box);
  putMaskKeyframe(node, 1.01, { ...base, x: 60 }, box);
  assert.equal(readMaskKeyframes(node).length, 2, 'the nearby keyframe was replaced, not duplicated');
  assert.equal(maskAtCssKey(base, readMaskKeyframes(node), 1.01).x, 60);
  removeMaskKeyframe(node, 0);
  assert.equal(readMaskKeyframes(node).length, 1);
  removeMaskKeyframe(node, 0);
  assert.equal(readMaskKeyframes(node).length, 1, 'the last keyframe is kept');
});

test('tracked samples produce keyframes with manual offset and low-confidence gaps marked', () => {
  const keys = maskKeyframesFromTrack(base, [
    { t: 0, x: 30, y: 40, confidence: 0.9 },
    { t: 0.5, x: 40, y: 45, confidence: 0.1 },
    { t: 1, x: 60, y: 50, confidence: 0.9 },
  ], box, { alpha: 1, offset: { x: 5, y: 0 } });
  assert.equal(keys.length, 2);
  assert.equal(keys[0].t, 0);
  assert.equal(keys[1].t, 1);
  assert.equal(maskAtCssKey(base, keys, 0).x, 35, 'manual offset stays on top of tracking');
});

test('clip attrs carry mask keyframes written from the inspector and clear on removal', () => {
  const first = maskKeyframeAttrs({ alt: 'bag' }, 1.25, 'radial-gradient(#000 50%, transparent 50%)', 'add');
  assert.ok(first);
  assert.equal(first.alt, 'bag', 'other attributes are preserved');
  const second = maskKeyframeAttrs(first, 2.5, 'radial-gradient(#000 70%, transparent 70%)', 'add');
  assert.ok(second);
  const node = el(second);
  assert.deepEqual(readMaskKeyframes(node).map((k) => k.t), [1.25, 2.5]);
  const replaced = maskKeyframeAttrs(second, 1.26, 'radial-gradient(#000 55%, transparent 55%)', 'add');
  assert.ok(replaced);
  assert.equal(readMaskKeyframes(el(replaced)).length, 2, 'a nearby keyframe replaces the old one');
  const cleared = maskKeyframeAttrs(replaced, 2.5, null, null);
  assert.ok(cleared);
  assert.equal(cleared[MASK_KEYFRAMES_ATTR], undefined);
  assert.equal(cleared.alt, 'bag');
  assert.equal(maskKeyframeAttrs({ alt: 'bag' }, 3, null, null), null, 'no change returns null');
});
