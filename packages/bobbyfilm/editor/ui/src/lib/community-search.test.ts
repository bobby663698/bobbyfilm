import { test } from 'node:test';
import assert from 'node:assert/strict';
import { communitySearch, type CommunityMatches } from './community-search.ts';

const empty = (): CommunityMatches => ({ films: [], skills: [], plugins: [], packs: [], creators: [] });

test('two places searching the same words at once share one request; other words ask separately; a settled or failed search asks again', async () => {
  let calls = 0;
  let finish!: (value: CommunityMatches) => void;
  const load = () => { calls += 1; return new Promise<CommunityMatches>((done) => { finish = done; }); };
  const url = '/api/community/search?q=t01';
  const a = communitySearch(url, load);
  const b = communitySearch(url, load);
  assert.equal(a, b);
  assert.equal(calls, 1);
  /* the same moment, another search: its own request */
  const other = communitySearch('/api/community/search?q=pack', () => { calls += 1; return Promise.resolve({ ...empty(), packs: ['p1'] }); });
  assert.equal(calls, 2);
  assert.deepEqual((await other).packs, ['p1']);
  finish({ ...empty(), films: ['f1'] });
  assert.deepEqual((await a).films, ['f1']);
  assert.deepEqual((await b).films, ['f1']);
  /* settled: asked again, it asks again */
  const again = communitySearch(url, () => { calls += 1; return Promise.resolve(empty()); });
  assert.equal(calls, 3);
  assert.deepEqual(await again, empty());
  /* failed: forgotten, so the next ask retries */
  await assert.rejects(communitySearch('/api/community/search?q=bad', () => Promise.reject(new Error('500'))), /500/);
  const retried = await communitySearch('/api/community/search?q=bad', () => { calls += 1; return Promise.resolve({ ...empty(), skills: ['s1'] }); });
  assert.deepEqual(retried.skills, ['s1']);
  assert.equal(calls, 4);
});
