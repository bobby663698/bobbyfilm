import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCommunityRefresh } from './community-refresh.mjs';
import { readFeed } from './community-feed.mjs';
import { forgetIndex, listExamples, listFeatured } from './examples.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('withdrawing and reinstating a skill refreshes Discover even when no version changed', async t => {
  const before = process.env.BOBBYFILM_COMMUNITY_URL;
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://localhost:4044';
  t.after(() => {
    forgetIndex();
    if (before === undefined) delete process.env.BOBBYFILM_COMMUNITY_URL;
    else process.env.BOBBYFILM_COMMUNITY_URL = before;
  });
  const home = mkdtempSync(join(tmpdir(), 'bf-withdrawal-'));
  const skills = [{ name: 'mosaic', owner: 'mira', via: 'bobbyfilm', version: '1.3.7' }];
  const check = revoked => checkCommunityRefresh({ source: 'bobbyfilm', home,
    fetchImpl: async () => Response.json({ version: 1, examples: [], skills, revoked }) });
  const listed = await check();
  const withdrawn = await check([{ uid: 'mira/mosaic', reason: 'broken' }]);
  assert.ok(listed.skillsRevision && withdrawn.skillsRevision);
  assert.notEqual(withdrawn.skillsRevision, listed.skillsRevision);
  assert.notEqual(withdrawn.revision, listed.revision);
  assert.deepEqual(await check([{ uid: 'mira/mosaic', reason: 'broken' }]), withdrawn);
  assert.deepEqual(await check([]), listed);
});

test('offline pages can be viewed but cannot end pagination or authorize an import', async () => {
  let items = [{ name: 'scene', owner: 'mira', via: 'openfilm', title: 'Scene', hosted: { manifest: 'a'.repeat(64), remixable: true } }];
  const page = (requireFresh = false) => readFeed(new URLSearchParams({ kind: 'films' }), {
    requireFresh, fetch: async () => Response.json({ items, total: items.length }, { headers: { 'x-openfilm-edge': 'stale' } }),
  });
  assert.equal((await page()).items.length, 1);
  await assert.rejects(page(true), {status: 503});
  items = [];
  await assert.rejects(page(), {status: 503});
});

test('a stale proxy list at startup cannot overwrite a newer editor disk snapshot', async t => {
  const before = process.env.BOBBYFILM_COMMUNITY_URL;
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://localhost:4043';
  t.after(() => {
    forgetIndex();
    if (!before) delete process.env.BOBBYFILM_COMMUNITY_URL;
    else process.env.BOBBYFILM_COMMUNITY_URL = before;
  });
  const home = mkdtempSync(join(tmpdir(), 'bf-disk-'));
  const reply = (name, stale = false) => async () => Response.json({ version: 1, skills: [],
    examples: [{ name, owner:'mira', via:'openfilm', title:name, hosted:{manifest:'a'.repeat(64)} }] },
    { headers: stale ? { 'x-openfilm-edge': 'stale' } : {} });
  const options = { home, source:'bobbyfilm' };
  assert.ok((await checkCommunityRefresh({ ...options, fetchImpl:reply('new') })).revision);
  forgetIndex();
  assert.equal((await listExamples({ ...options, fetchImpl:reply('old',true) }))[0].id, 'mira.new');
  forgetIndex();
  assert.equal((await listExamples({ ...options, fetchImpl:async () => { throw new Error('offline'); } }))[0].id, 'mira.new');
});

test('refresh updates the visible list and shelves before returning, preserving both and the revision on stale or malformed replies', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'bf-refresh-'));
  const before = process.env.BOBBYFILM_COMMUNITY_URL;
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://localhost:4041';
  t.after(() => {
    forgetIndex();
    if (!before) delete process.env.BOBBYFILM_COMMUNITY_URL;
    else process.env.BOBBYFILM_COMMUNITY_URL = before;
  });
  const film = name => ({ name, owner: 'mira', via: 'openfilm', title: name, hosted: { manifest: 'a'.repeat(64) } });
  const raw = name => ({ version: 1, skills: [], examples: [film(name)], featured: { homeItems: { films: ['example:mira/' + name] } } });
  let reply = raw('first'), stale = false, calls = 0;
  const options = { source: 'bobbyfilm', home, fetchImpl: async () => {
    calls++;
    return Response.json(reply, { headers: stale ? { 'x-openfilm-edge': 'stale' } : {} });
  } };
  const first = await checkCommunityRefresh(options);
  assert.ok(first.revision);
  assert.deepEqual(first.films, ['mira.first']);
  reply = raw('second');
  const [next, same] = await Promise.all([checkCommunityRefresh(options), checkCommunityRefresh(options)]);
  assert.notEqual(first.revision, next.revision);
  assert.deepEqual(next, same);
  assert.equal(calls, 2);
  assert.equal((await listExamples(options))[0].id, 'mira.second');
  assert.deepEqual((await listFeatured(options)).homeItems.films, ['example:mira/second']);
  stale = true;
  reply = raw('old');
  assert.equal((await checkCommunityRefresh(options)).revision, undefined);
  stale = false;
  reply = { version: 1, skills: [], examples: [{ via: 'openfilm' }] };
  assert.equal((await checkCommunityRefresh(options)).revision, undefined);
  reply = { version: 1, skills: [], examples: [] };
  assert.equal((await checkCommunityRefresh(options)).revision, undefined);
  assert.equal((await listExamples(options))[0].id, 'mira.second');
  assert.deepEqual((await listFeatured(options)).homeItems.films, ['example:mira/second']);
  reply = raw('second');
  assert.deepEqual(await checkCommunityRefresh(options), next);
});

test('a failed, rate-limited or incomplete answer gives only a retry delay, never a prior revision', async t => {
  const before = process.env.BOBBYFILM_COMMUNITY_URL;
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://localhost:4042';
  t.after(() => {
    forgetIndex();
    if (!before) delete process.env.BOBBYFILM_COMMUNITY_URL;
    else process.env.BOBBYFILM_COMMUNITY_URL = before;
  });
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const home = mkdtempSync(join(tmpdir(), 'bf-refresh-'));
  const check = fetchImpl => checkCommunityRefresh({ fetchImpl, home, source: 'bobbyfilm' });
  const first = await check(async () => Response.json({ version: 1, skills: [], examples: [] }, { headers: { etag: 'W/"rev-1"' } }));
  assert.ok(first.revision);
  assert.deepEqual(await check(async () => { throw new Error('offline'); }), { retryAfterMs: 5000 });
  assert.deepEqual(await check(async () => Response.json({ version: 1, skills: [] })), { retryAfterMs: 5000 });
  const limited = await check(async () => new Response(null, { status: 429, headers: { 'retry-after': '12' } }));
  assert.deepEqual(limited, { retryAfterMs: 12_000, limited: true });
});
