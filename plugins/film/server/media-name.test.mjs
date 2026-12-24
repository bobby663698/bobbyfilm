import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaExportStem, stripMediaExt } from './media-name.mjs';

test('a source label keeps its extension out of the export stem', () => {
  assert.equal(stripMediaExt('bars.mp4'), 'bars');
  assert.equal(stripMediaExt('Take 01.MOV'), 'Take 01');
  assert.equal(stripMediaExt('voice.wav'), 'voice');
  assert.equal(stripMediaExt('my.film'), 'my.film');
  assert.equal(mediaExportStem({ source: 'clips/bars.mp4', label: 'bars.mp4', from: 0, to: 0.48 }), 'bars 0-0.48s');
});

test('a source clip name carries the source in/out and a dedupe number for repeats', () => {
  const used = new Set();
  const first = mediaExportStem({ source: 'a/bars.mp4', label: 'bars.mp4', from: 0, to: 0.48, used });
  const second = mediaExportStem({ source: 'a/bars.mp4', label: 'bars.mp4', from: 0, to: 1.0, used });
  const third = mediaExportStem({ source: 'b/bars.mp4', label: 'bars.mp4', from: 0, to: 0.48, used });
  assert.equal(first, 'bars 0-0.48s');
  assert.equal(second, 'bars 0-1s');
  assert.equal(third, 'bars 0-0.48s 2');
  assert.equal(mediaExportStem({ source: 'a/bars.mp4', label: 'bars.mp4', from: 2.5, to: null, used }), 'bars 2.5s-end');
});

test('a name typed at export time still loses a repeated media extension', () => {
  assert.equal(mediaExportStem({ source: 'a/bars.mp4', label: 'bars.mp4', name: 'My cut.mp4', from: 0, to: 1 }), 'My cut');
});
