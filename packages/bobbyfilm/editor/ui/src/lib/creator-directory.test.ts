import assert from 'node:assert/strict';
import test from 'node:test';
import {
  batchUpdateAllowed,
  updateOffers,
  seeUpdates,
  readSeenUpdates,
  offerId,
  canReuse,
  catalog,
  selectEntries,
  updatedPosts,
  confirmedWorkflow,
  type Filter,
  type Directory,
} from './creator-directory.ts';
import type { Example, SkillEntry } from './project-sources';

test('installed update reminders identify the exact offer, exclude withdrawals and require individual review', () => {
  const old: SkillEntry = {
    uid:'s/one', name:'one', source:'official', description:'', scripts:0, installed:true, version:'1.0.0',
    update:{ version:'1.1.0', commit:'a' },
  };
  const plugin: SkillEntry = { ...old, uid:'s/two', page:true, update:{...old.update!, unsigned:true} };
  const offers = updateOffers([old,plugin,old,
    {...old, uid:'s/disabled', revoked:{reason:'rights'}},
    {...old, uid:'s/hidden', installed:false},
    {...old, uid:'s/removed', update:undefined},
    {...old, uid:'s/private', source:'mine'},
  ], k=>k.name,k=>!!k.page);
  assert.deepEqual(offers.map(o=>[o.uid,o.plugin,o.review]), [['s/one',false,false],['s/two',true,true]]);
  assert.equal(batchUpdateAllowed(old), true);
  assert.equal(batchUpdateAllowed(plugin), false);
  assert.equal(batchUpdateAllowed({...old, update:{...old.update!, needsBobbyFilm:'5.0.0'}}), false);
  assert.equal(batchUpdateAllowed({...old, update:{...old.update!, adds:{program:true}}}), false);
  let stored = 'invalid data';
  const storage = {getItem:()=>stored, setItem:(_key:string,v:string)=>{stored=v;}};
  assert.equal(readSeenUpdates(storage).size,0);
  seeUpdates(offers,storage);
  const read = readSeenUpdates(storage);
  assert.equal(offers.every(o=>read.has(offerId(o))), true);
  assert.equal(read.has(offerId({...offers[0]!,commit:'b'})), false);
});

const film = (id: string, at?: string): Example => ({
  id,
  title: id,
  owner: 'Test',
  url: '',
  at,
  source: 'openfilm',
  description: '',
  poster: null,
  video: null,
  duration: null,
  category: null,
  segments: [],
});
const directory: Directory = {
  local: false,
  moderator: false,
  me: { id: 'me', name: 'Editor' },
  notifications: [],
  following: ['artist'],
  posts: [
    {
      id: 'one',
      title: 'Fresh',
      kind: 'template',
      author: 'artist',
      name: 'Creator',
      description: '',
      at: '2026-12-31T22:00:00Z',
      submitted: '2026-12-31T10:00:00Z',
      state: 'published',
      workflow: null,
      reuse: false,
      url: 'https://example.org/',
      likes: 3,
      liked: false,
      comments: [],
    },
  ],
};
const query: Filter = { view: 'latest', kind: 'all', source: 'all', folder: '', query: '' };
test('a preview does not grant import after withdrawal, changed terms or changed content', () => {
  const workflow = { version: 1 as const, name: 'Draft', nodes: [{ id: 'a', kind: 'input' }], edges: [] };
  const post = { ...directory.posts[0], workflow, reuse: true };
  const current = { ...directory, posts: [post] };
  assert.deepEqual(confirmedWorkflow(post, current), workflow);
  assert.equal(confirmedWorkflow(post, { ...directory, posts: [] }), null);
  assert.equal(confirmedWorkflow(post, { ...directory, posts: [{ ...post, reuse: false }] }), null);
  assert.equal(confirmedWorkflow(post, { ...directory, posts: [{ ...post, state: 'pending' }] }), null);
  assert.equal(confirmedWorkflow(post, { ...directory, posts: [{ ...post, workflow: { ...workflow, name: 'Changed' } }] }), null);
});
test('updates disregard initial listings, own entries, already seen posts and withdrawn works', () => {
  const before = { ...directory, posts: [] };
  assert.deepEqual(updatedPosts(null, directory, []), []);
  assert.deepEqual(updatedPosts(before, directory, []), ['one']);
  assert.deepEqual(updatedPosts(directory, directory, ['one']), ['one']);
  assert.deepEqual(updatedPosts(directory, directory, []), []);
  assert.deepEqual(updatedPosts(directory, before, ['one']), []);
  assert.deepEqual(updatedPosts(before, { ...directory, posts: [{ ...directory.posts[0], author: 'me' }] }, []), []);
  assert.deepEqual(updatedPosts(before, { ...directory, posts: [{ ...directory.posts[0], state: 'pending' }] }, []), []);
});
const list = catalog([film('one'), film('two', '2026-12-31T18:30:00+08:00'), film('one')], directory, new Set(['example:one']), {
  two: 7,
});
test('uses the cached cover when present and preserves the original CDN fallback', () => {
  const f = { ...film('covered'), poster: 'original', picture: '/cached', pictureAt: 'https://example.org/fallback.jpg' };
  const [entry] = catalog([f], null, new Set(), {});
  assert.equal(entry.poster, '/cached');
  assert.equal(entry.film?.pictureAt, f.pictureAt);
});
test('independent IDs, real publish dates and per-source bookmarks', () => {
  assert.deepEqual(
    selectEntries(list, directory, {}, query).map((x) => x.title),
    ['Fresh', 'two', 'one']
  );
  assert.deepEqual(
    selectEntries(list, directory, {}, { ...query, source: 'openfilm', view: 'popular' }).map((x) => x.title),
    ['two', 'one']
  );
  assert.deepEqual(
    selectEntries(list, directory, {}, { ...query, view: 'following' }).map((x) => x.title),
    ['Fresh']
  );
  const saved = { 'openfilm:film:one': 'demo', 'bobbyfilm:post:one': 'templates' };
  assert.deepEqual(
    selectEntries(list, directory, saved, { ...query, view: 'saved', folder: 'demo' }).map((x) => x.title),
    ['one']
  );
  assert.equal(selectEntries(list, directory, {}, { ...query, view: 'daily' }, new Date(2027, 0, 1)).length, 3);
});
test('unapproved works stay out of every public view and reuse is opt-in for external films', () => {
  assert.equal(canReuse(film('x')), false);
  assert.equal(canReuse({ ...film('x'), remixable: false }), false);
  assert.equal(canReuse({ ...film('x'), remixable: true }), true);
  const pending: Directory = { ...directory, posts: [{ ...directory.posts[0], author: 'me', state: 'pending', at: null }] };
  const items = catalog([], pending, new Set(), {});
  for (const view of ['latest', 'popular', 'daily', 'following', 'saved'] as const)
    assert.deepEqual(selectEntries(items, pending, {}, { ...query, view }), []);
  assert.equal(selectEntries(items, pending, {}, { ...query, view: 'mine' }).length, 1);
});
