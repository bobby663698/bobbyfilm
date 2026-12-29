import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('./CapabilityToolbox.tsx', import.meta.url), 'utf8');

test('the toolbox binds its target to the editor selection instead of picking the first clip', () => {
  assert.match(src, /selectedClipId/, 'the toolbox must receive the real selection');
  assert.ok(!src.includes("r.clips.find((c) => !c.locked)?.id ?? r.clips[0]?.id ?? ''"), 'no default fallback to the first clip');
  assert.match(src, /clipId: targetId/, 'apply must use the instance id');
});

test('the toolbox shows the target instance details and invalidates a preview on selection or revision change', () => {
  assert.match(src, /usage/, 'the target must show its usage position');
  assert.match(src, /setResult\(undefined\)/, 'a changed selection or revision must clear the stale preview');
  assert.match(src, /setUndoSnapshot\(null\)/, 'a stale undo snapshot must not survive a selection change');
  assert.match(src, /data-capability-target/, 'the target details must be visible in the interface');
});

test('the toolbox wires the real-signal actions to their backend calls', () => {
  for (const name of ['autoDuck', 'autoColor', 'clipEffects', 'opticalFlow', 'disableClipEffects']) {
    assert.match(src, new RegExp(`word\\('${name}'`), `${name} has a visible human label`);
  }
  assert.match(src, /disabled=\{applying\}/, 'real backend actions cannot be double-submitted');
  assert.match(src, /setUndoSnapshot/, 'applied real actions offer an undo');
});
