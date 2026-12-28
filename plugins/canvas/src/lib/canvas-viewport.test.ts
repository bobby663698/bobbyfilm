import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearViewport, readViewport, viewportKey, writeViewport, type ViewStorage } from './canvas-viewport.ts';

const mem = (initial = ''): ViewStorage & { data: string } => {
  const o = { data: initial, getItem() { return this.data; }, setItem(_k: string, v: string) { this.data = v; } };
  return o;
};

test('a view is kept and read back by project and board', () => {
  const s = mem();
  assert.equal(readViewport(s, 'p1', 'main'), null);
  writeViewport(s, 'p1', 'main', { x: -120, y: 45, zoom: 1.75 });
  assert.deepEqual(readViewport(s, 'p1', 'main'), { x: -120, y: 45, zoom: 1.75 });
  assert.equal(readViewport(s, 'p1', 'other'), null, 'another board keeps its own view');
  assert.equal(readViewport(s, 'p2', 'main'), null, 'another project keeps its own view');
  writeViewport(s, 'p1', 'other', { x: 0, y: 0, zoom: 0.4 });
  assert.deepEqual(readViewport(s, 'p1', 'main'), { x: -120, y: 45, zoom: 1.75 });
  writeViewport(s, 'p1', 'main', { x: 10, y: 20, zoom: 0.8 });
  assert.deepEqual(readViewport(s, 'p1', 'main'), { x: 10, y: 20, zoom: 0.8 });
  clearViewport(s, 'p1', 'main');
  assert.equal(readViewport(s, 'p1', 'main'), null);
  assert.deepEqual(readViewport(s, 'p1', 'other'), { x: 0, y: 0, zoom: 0.4 });
});

test('broken or impossible views are ignored and never saved', () => {
  const s = mem('{not json');
  assert.equal(readViewport(s, 'p', 'b'), null);
  writeViewport(s, 'p', 'b', { x: 0, y: 0, zoom: 0 });
  assert.equal(readViewport(s, 'p', 'b'), null);
  writeViewport(s, 'p', 'b', { x: Number.NaN, y: 0, zoom: 1 });
  assert.equal(readViewport(s, 'p', 'b'), null);
  writeViewport(s, 'p', 'b', { x: 0, y: 0, zoom: 1 });
  assert.deepEqual(readViewport(s, 'p', 'b'), { x: 0, y: 0, zoom: 1 });
  assert.equal(viewportKey('p', 'b'), 'p/b');
});
