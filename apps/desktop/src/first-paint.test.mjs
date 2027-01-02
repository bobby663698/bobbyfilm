import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterFirstPaint } from './first-paint.mjs';

test('desktop work waits for first paint, not just load', async () => {
  const load = Promise.withResolvers(), paint = Promise.withResolvers();
  const order = [];
  const ready = afterFirstPaint(load.promise, () => { order.push('paint requested'); return paint.promise; }).then(() => order.push('desktop'));
  assert.deepEqual(order, []);
  load.resolve();
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(order, ['paint requested']);
  paint.resolve();
  await ready;
  assert.deepEqual(order, ['paint requested','desktop']);
});
test('a broken or destroyed splash does not block startup or start it twice', async () => {
  await afterFirstPaint(Promise.reject(new Error('load')), () => Promise.resolve());
  await afterFirstPaint(Promise.resolve(), () => Promise.reject(new Error('destroyed')));
  const slow = Promise.withResolvers();
  let paints = 0;
  await afterFirstPaint(slow.promise, async () => { paints++; }, 5);
  slow.resolve();
  await new Promise(r=>setImmediate(r));
  assert.equal(paints, 0);
  await afterFirstPaint(Promise.resolve(), () => new Promise(()=>{}), 5);
});
