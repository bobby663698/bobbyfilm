import test from 'node:test';
import assert from 'node:assert/strict';
import { planClipEffects } from './clip-effects.mjs';
import { autoColor, matchReference, logColorWheels } from './auto-color.mjs';

test('clip effects are independent switches and cap shutter, samples and slow motion', () => {
  assert.equal(planClipEffects({}).filter, '');
  const all = planClipEffects({ denoise: 3, deflicker: 5, motionBlur: true, shutter: 0.5, samples: 4, opticalFlow: true, slowFactor: 0.5, fps: 30, minterpolateAvailable: true });
  assert.equal(all.ok, true);
  assert.equal(all.opticalFlowClaimed, true);
  assert.equal(all.shutter, 180);
  assert.match(all.filter, /hqdn3d=/);
  assert.match(all.filter, /deflicker=mode=pm:size=5/);
  assert.match(all.filter, /tmix=frames=/);
  assert.match(all.filter, /minterpolate=fps=60/);
  assert.deepEqual(all.applied, ['denoise', 'deflicker', 'motionBlur', 'opticalFlow']);
  const degraded = planClipEffects({ opticalFlow: true, slowFactor: 0.5, minterpolateAvailable: false });
  assert.equal(degraded.opticalFlowClaimed, false);
  assert.ok(degraded.downgraded.includes('opticalFlow-unavailable'));
  assert.match(degraded.filter, /tblend=all_mode=average/);
  const noSlow = planClipEffects({ opticalFlow: true, slowFactor: 2 });
  assert.equal(noSlow.filter, '');
  const extreme = planClipEffects({ motionBlur: true, shutter: 5, samples: 99, denoise: 99 });
  assert.ok(extreme.shutter <= 360);
  assert.match(extreme.filter, /tmix=frames=16/);
});

test('auto colour protects skin warmth, highlights and shadow detail, and honours presets', () => {
  const plain = autoColor({ measured: { luma: 0.35, contrast: 0.5, sat: 0.5, warmth: 0 }, target: { luma: 0.5, contrast: 0.5, sat: 0.6, warmth: 0.3 }, skinProtect: true });
  assert.equal(plain.ok, true);
  assert.equal(plain.css['--fx-brightness'], '114%');
  assert.equal(plain.highlightsClipped, false);
  assert.ok(parseFloat(plain.css['--fx-hue']) <= 6);
  const unguarded = autoColor({ measured: { luma: 0.35, warmth: 0 }, target: { luma: 0.5, warmth: 0.3 }, skinProtect: false });
  assert.ok(parseFloat(unguarded.css['--fx-hue']) > parseFloat(plain.css['--fx-hue']));
  const preset = autoColor({ measured: {}, preset: { '--fx-brightness': '108%', '--fx-bad': 'evil' } });
  assert.equal(preset.css['--fx-brightness'], '108%');
  assert.equal(preset.css['--fx-bad'], undefined);
  assert.match(preset.eq, /eq=brightness=/);
  const matched = matchReference({ luma: 0.4, sat: 0.3 }, { luma: 0.52, sat: 0.5 });
  assert.ok(parseFloat(matched.css['--fx-brightness']) > 100);
  assert.ok(parseFloat(matched.css['--fx-saturate']) > 100);
});

test('Log colour wheels stay in range and limit red push for skin protection', () => {
  const wheels = logColorWheels({ shadows: [0.9, 0, -0.4], midtones: [1, 0.5, 0], highlights: [0.8, 0.8, 0.8] }, { skinProtect: true });
  assert.equal(wheels.ok, true);
  assert.match(wheels.filter, /colorbalance=/);
  assert.match(wheels.midtones, /rm=0\.2/);
  assert.match(wheels.highlights, /rh=0\.2/);
  const free = logColorWheels({ midtones: [1, 0, 0] }, { skinProtect: false });
  assert.match(free.midtones, /rm=0\.35/);
});
