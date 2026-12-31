import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshCommunity, onCommunityChange } from './community-live.ts';
import { communitySync } from './community-sync.ts';

test('manual and automatic refresh share work and preserve the last good timestamp offline', async () => {
  const previous = globalThis.fetch;
  let calls = 0, changes = 0;
  const off = onCommunityChange(e => { if (e.change === 'index') changes++; });
  const fake = (input: unknown, status = 200) => {
    globalThis.fetch = async () => { calls++; return Response.json(input, { status }); };
  };
  try {
    fake({ revision: 'v1' });
    const a = refreshCommunity(), b = refreshCommunity();
    assert.equal(a,b);await a;assert.equal(calls,1);assert.equal(changes,1);
    const good = communitySync().lastSuccessAt;assert.ok(good);
    for (const input of [{ revision:'v1', stale:true },{ revision:' ' },{ revision:{} },{ retryAfterMs:5000 }]) {
      fake(input);await refreshCommunity();assert.ok(communitySync().error);assert.equal(communitySync().lastSuccessAt,good);
    }
    fake({},503);await refreshCommunity();assert.equal(communitySync().lastSuccessAt,good);
    fake({ revision:'v2' });await refreshCommunity();
    assert.equal(communitySync().error,null);assert.equal(changes,2);
    await refreshCommunity();assert.equal(changes,2);
  } finally { globalThis.fetch = previous; off(); }
});
