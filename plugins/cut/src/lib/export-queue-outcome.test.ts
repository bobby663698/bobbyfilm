import assert from 'node:assert/strict';
import { test } from 'node:test';
import { queueEach } from './export-queue-outcome.ts';

test('an accepted target is registered at once; a later failure lists accepted, failed and untried', async () => {
  const accepted: string[] = [];
  const out = await queueEach(['A', 'B', 'C', 'D'], (id) => id, async (id) => {
    if (id === 'C') throw new Error('C unavailable');
    return id;
  }, (id) => accepted.push(id));
  assert.deepEqual(accepted, ['A', 'B']);
  assert.deepEqual(out, {
    accepted: ['A', 'B'],
    failed: [{ id: 'C', error: 'C unavailable' }],
    untried: ['D'],
  });
});

test('a first-target failure leaves every later target untried and nothing accepted', async () => {
  let calls = 0;
  const out = await queueEach(['A', 'B'], (id) => id, async () => { calls += 1; throw new Error('engine down'); });
  assert.equal(calls, 1);
  assert.deepEqual(out, { accepted: [], failed: [{ id: 'A', error: 'engine down' }], untried: ['B'] });
});
