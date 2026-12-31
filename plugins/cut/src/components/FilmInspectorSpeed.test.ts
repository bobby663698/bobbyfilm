import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

// Guard the selection branches as well as the curve math covered in speed-ramp.test.ts.
// The old section was gated by blocks.length === 1 inside the multiple-selection panel.
const source = readFileSync(new URL('./FilmInspector.tsx', import.meta.url), 'utf8');
const single = source.slice(source.indexOf('<ClipPanel'), source.indexOf('<MultiClipPanel'));
const clip = source.slice(source.indexOf('function ClipPanel('), source.indexOf('function TimingSection('));
const timing = source.slice(source.indexOf('function TimingSection('), source.indexOf('const SPEED_PLACES'));
const many = source.slice(source.indexOf('function MultiClipPanel('));

test('only an unlocked forward single clip can offer its own curve beside normal speed', () => {
  assert.ok(/ramp=\{locked \|\| clip.reverse \? null : .*speedRampOf\?\.\(\[clip\]\)/.test(single));
  assert.ok(/<TimingSection\b[^>]*\bramp=\{ramp\}/.test(clip));
  assert.ok(/<SpeedField\b[\s\S]*canSpeed && ramp \? <SpeedRampSection\b[^>]*sourceMs=\{ramp\.sourceMs\}[^>]*onApply=\{ramp\.onApply\}/.test(timing));
});

test('multiple clips keep their shared speed control without offering a single-clip curve', () => {
  assert.ok(many.includes('manySpeedOf(blocks)'));
  assert.ok(!many.includes('speedRampOf') && !many.includes('<SpeedRampSection'));
  assert.equal(source.match(/<SpeedRampSection\b/g)?.length, 1);
});
