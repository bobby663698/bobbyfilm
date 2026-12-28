import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('./mask-keyframe-runtime.js', import.meta.url), 'utf8');
new Function('globalThis', 'document', code)(globalThis, { querySelectorAll: () => [] });
const { interpolateCss, applyAt } = globalThis.bobbyfilmMaskKeyframe;

test('numeric stops of matching mask CSS interpolate smoothly', () => {
  const a = 'linear-gradient(0deg, #000 10%, #000 40%, transparent 40.5%, transparent 100%)';
  const b = 'linear-gradient(0deg, #000 50%, #000 80%, transparent 80.5%, transparent 100%)';
  assert.equal(interpolateCss(a, b, 0.5), 'linear-gradient(0deg, #000 30%, #000 60%, transparent 60.5%, transparent 100%)');
  assert.equal(interpolateCss(a, b, 0), a);
  assert.equal(interpolateCss(a, b, 1), b);
});

test('a topology change holds the nearer shape instead of jumping', () => {
  const a = 'linear-gradient(0deg, #000 10%, transparent 20%)';
  const b = 'radial-gradient(ellipse 30% 30% at 50% 50%, #000 100%, transparent 110%)';
  assert.equal(interpolateCss(a, b, 0.2), a);
  assert.equal(interpolateCss(a, b, 0.8), b);
});

test('applyAt sets interpolated mask-image on every keyframed element at film time', () => {
  const el = {
    attr: null,
    style: { values: {}, setProperty(k, v, p) { this.values[k] = v; this.priority = p; } },
    getAttribute(n) { return n === 'data-mask-keyframes' ? this.attr : null; },
  };
  el.attr = JSON.stringify({ keys: [
    { t: 0, maskImage: 'linear-gradient(0deg, #000 10%, transparent 20%)', maskComposite: 'intersect' },
    { t: 2, maskImage: 'linear-gradient(0deg, #000 50%, transparent 60%)', maskComposite: 'intersect' },
  ] });
  const touched = applyAt(1, [{ el, keys: JSON.parse(el.attr).keys }]);
  assert.equal(touched, 1);
  assert.equal(el.style.values['mask-image'], 'linear-gradient(0deg, #000 30%, transparent 40%)');
  assert.equal(el.style.priority, 'important');
  assert.equal(el.style.values['mask-composite'], 'intersect');
});
