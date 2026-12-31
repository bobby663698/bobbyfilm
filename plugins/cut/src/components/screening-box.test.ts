import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pictureArea, boxBetween, boxAtFrame } from './export/screening-box.ts';

test('the drawing surface follows contained video pixels, never the black bars', () => {
  assert.deepEqual(pictureArea(180, 320, 1600, 900), { left: 0, top: 109.375, width: 180, height: 101.25 });
  assert.deepEqual(pictureArea(320, 180, 900, 1600), { left: 109.375, top: 0, width: 101.25, height: 180 });
  assert.deepEqual(pictureArea(180, 320, 1080, 1920), { left: 0, top: 0, width: 180, height: 320 });
  assert.equal(pictureArea(180, 320, 0, 0), null);
});

test('either drag direction works and captured pointer movement stays inside the visible image', () => {
  const surface = { left: 100, top: 250, width: 200, height: 100 };
  const a = { x: 150, y: 275 }, b = { x: 250, y: 325 };
  const expected = { x: .25, y: .25, w: .5, h: .5 };
  assert.deepEqual(boxBetween(surface, a, b), expected);
  assert.deepEqual(boxBetween(surface, b, a), expected);
  assert.deepEqual(boxBetween(surface, a, { x: -100, y: 650 }), { x: 0, y: .25, w: .25, h: .75 });
  assert.equal(boxBetween(surface, { x: 160, y: 245 }, a), null);
  assert.equal(boxBetween(surface, a, { x: 151, y: 275.5 }), null);
  assert.equal(boxBetween(surface, a, { x: NaN, y: 400 }), null);
});

test('a box can only reappear on the precise project, item, export version and frame it annotates', () => {
  const box = { x: .25, y: .1, w: .5, h: .9 };
  const note = { projectId: 'p', itemId: 'a', sourceVersion: 'v2', frameMs: 1200, box };
  assert.deepEqual(boxAtFrame(note, 'p', 'a', 'v2', 1200), box);
  for (const changed of [{projectId:'q'}, {itemId:'b'}, {sourceVersion:'v1'}, {frameMs:1233}, {box:{...box,w:.9}}, {box:null}]) {
    assert.equal(boxAtFrame({...note,...changed}, 'p', 'a', 'v2', 1200), null);
  }
});
