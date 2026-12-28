import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCommunityRefresh } from './community-refresh.mjs';

test('a real index answer carries its revision; a failure gives only a retry delay', async () => {
  let reads = 0;
  const ok = await checkCommunityRefresh({
    read: async () => { reads += 1; return { raw: { version: 1, skills: [] }, from: 'test' }; },
    tag: () => 'W/"rev-1"',
    retryMs: () => 0,
  });
  assert.deepEqual(ok, { revision: 'W/"rev-1"' });
  assert.equal(reads, 1);

  const offline = await checkCommunityRefresh({
    read: async () => { throw new Error('offline'); },
    tag: () => 'W/"rev-1"',
    retryMs: () => 0,
  });
  assert.deepEqual(offline, { retryAfterMs: 5000 });

  const limited = await checkCommunityRefresh({
    read: async () => { throw new Error('429'); },
    tag: () => null,
    retryMs: () => 12_000,
  });
  assert.deepEqual(limited, { retryAfterMs: 12_000 });

  const broken = await checkCommunityRefresh({
    read: async () => ({ raw: { version: 1, skills: [] }, from: 'test' }),
    tag: () => null,
    retryMs: () => 0,
  });
  assert.deepEqual(broken, { retryAfterMs: 5000 });
});
