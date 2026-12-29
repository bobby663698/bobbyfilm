import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_CLASSES, assetClassOf, assetSourceOf, assetSourcesIn, matchesAsset, onceShared, searchAssets } from './asset-search.ts';
import { libraryDragItem } from './library.ts';
import type { LibraryItem } from './library.ts';

const item = (over: Partial<LibraryItem> & Pick<LibraryItem, 'id' | 'cat' | 'kind'>): LibraryItem => ({
  group: 'g', name: { en: over.id }, ...over,
});

const ITEMS: LibraryItem[] = [
  item({ id: 'filters/mono', cat: 'filter', kind: 'look', group: 'mono', name: { en: 'Mono', zh: '黑白' }, tags: ['film'] }),
  item({ id: 'effects/snow', cat: 'effect', kind: 'page', group: 'winter', name: { en: 'Snow' }, tags: ['film'] }),
  item({ id: 'stickers/heart', cat: 'sticker', kind: 'page', group: 'emoji', name: { en: 'Heart', zh: '爱心' } }),
  item({ id: 'audio/music/calm.mp3', cat: 'music', kind: 'sound', group: 'calm', name: { en: 'Calm' } }),
  item({ id: 'audio/sfx/whoosh.mp3', cat: 'sound', kind: 'sound', group: 'foley', name: { en: 'Whoosh' } }),
  item({ id: 'templates/opening', cat: 'template', kind: 'group', group: 'intro', name: { en: 'Opening' } }),
  item({ id: 'text/text', cat: 'text', kind: 'page', group: 'text', name: { en: 'Text' } }),
  item({ id: 'text/motions/in', cat: 'text', kind: 'textmotion', group: 'in', name: { en: 'Fade in' } }),
  item({ id: 'text/art/neon', cat: 'text', kind: 'textstyle', group: 'art', name: { en: 'Neon' } }),
  item({ id: 'motions/clip-in', cat: 'effect', kind: 'motion', group: 'in', name: { en: 'Clip in' } }),
  item({ id: 'media/community-clip', cat: 'media', kind: 'file', group: 'pack-a', by: 'maker', name: { en: 'Street walk' } }),
  item({ id: 'media/official-clip', cat: 'media', kind: 'file', group: 'pack-b', name: { en: 'Studio light' } }),
  item({ id: 'filters/bw-community', cat: 'filter', kind: 'look', group: 'pack-c', by: 'alice', name: { en: 'Noir' }, tags: ['film'] }),
  item({ id: 'filters/hidden-pack', cat: 'filter', kind: 'look', group: 'pack-h', name: { en: 'Hidden film look' } }),
  item({ id: 'filters/removed', cat: 'filter', kind: 'look', group: 'mono', name: { en: 'Removed film look' } }),
  item({ id: 'brand/luxury-noir', cat: 'brand', kind: 'look', group: 'kit', name: { en: 'Luxury Noir', zh: '奢华黑金' }, tags: ['brand', 'luxury'] }),
  item({ id: 'captions/thing', cat: 'captions' as LibraryItem['cat'], kind: 'page', group: 'g', name: { en: 'Caption film' } }),
];

const base = { added: ['pack-a', 'pack-c'], hidden: ['pack:pack-h'], removed: ['filters/removed'] };

test('the seven classes of the assets panel each take their categories', () => {
  assert.deepEqual(ASSET_CLASSES, ['files', 'characters', 'brand', 'music', 'stickers', 'effects', 'templates']);
  assert.equal(assetClassOf('media'), 'files');
  assert.equal(assetClassOf('voice'), 'characters');
  assert.equal(assetClassOf('music'), 'music');
  assert.equal(assetClassOf('sound'), 'music');
  assert.equal(assetClassOf('sticker'), 'stickers');
  assert.equal(assetClassOf('filter'), 'effects');
  assert.equal(assetClassOf('effect'), 'effects');
  assert.equal(assetClassOf('transition'), 'effects');
  assert.equal(assetClassOf('template'), 'templates');
  assert.equal(assetClassOf('text'), 'templates');
  assert.equal(assetClassOf('brand'), 'brand');
  /* the film's own panes are not assets of the panel */
  assert.equal(assetClassOf('captions'), null);
  assert.equal(assetClassOf('cover'), null);
});

test('one word finds things across categories, in the library only, and leaves out motions, the new line, hidden packs and removed things', () => {
  const hits = searchAssets(ITEMS, { ...base, query: 'film' });
  assert.deepEqual(hits.items.map((it) => it.id), ['filters/mono', 'effects/snow', 'filters/bw-community']);
  /* name in another language, and tags, both find it */
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: '黑白' }).items.map((it) => it.id), ['filters/mono']);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: '爱心' }).items.map((it) => it.id), ['stickers/heart']);
  /* a Community thing not added is not listed; one added is */
  assert.deepEqual(searchAssets(ITEMS, { query: 'street' }).items, []);
  assert.deepEqual(searchAssets(ITEMS, { added: ['pack-a'], query: 'street' }).items.map((it) => it.id), ['media/community-clip']);
  /* text motions, clip motions and the new-line action are never found */
  for (const word of ['Fade in', 'Clip in', 'Text']) {
    const ids = searchAssets(ITEMS, { ...base, query: word }).items.map((it) => it.id);
    assert.ok(!ids.includes('text/motions/in') && !ids.includes('motions/clip-in') && !ids.includes('text/text'), word);
  }
});

test('the class, source and favorites filters narrow the list and their counts follow the other filters', () => {
  const all = searchAssets(ITEMS, { ...base, query: 'film' });
  assert.deepEqual(all.classes, { effects: 3 });
  assert.deepEqual(all.sources, { official: 2, community: 1 });
  assert.equal(all.favorites, 0);

  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', source: 'community' }).items.map((it) => it.id), ['filters/bw-community']);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', source: 'official' }).items.map((it) => it.id), ['filters/mono', 'effects/snow']);
  /* counts: the class count follows the source picked, the source count does not (it is the filter that changed) */
  const bySource = searchAssets(ITEMS, { ...base, query: 'film', source: 'community' });
  assert.deepEqual(bySource.classes, { effects: 1 });
  assert.deepEqual(bySource.sources, { official: 2, community: 1 });
  /* the class count follows the favorites filter too, the favorites count follows class and source */
  const starred = searchAssets(ITEMS, { ...base, query: 'film', favorites: true, favoriteIds: ['filters/mono'] });
  assert.deepEqual(starred.items.map((it) => it.id), ['filters/mono']);
  assert.deepEqual(starred.classes, { effects: 1 });
  assert.equal(starred.favorites, 1);
  const starredCommunity = searchAssets(ITEMS, { ...base, query: 'film', source: 'community', favorites: true, favoriteIds: ['filters/mono'] });
  assert.deepEqual(starredCommunity.items, []);
  assert.equal(starredCommunity.favorites, 0);

  /* a class with nothing in it (brand) finds nothing; files finds the media items of the library */
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', category: 'brand' }).items, []);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'light', category: 'files' }).items.map((it) => it.id), ['media/official-clip']);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'light', category: 'effects' }).items, []);
});

test('where a thing comes from: bobbyfilm\'s own is official, another maker\'s is the Community\'s, this computer\'s is mine', () => {
  assert.equal(assetSourceOf({ by: undefined }), 'official');
  assert.equal(assetSourceOf({ by: 'bobbyfilm' }), 'official');
  assert.equal(assetSourceOf({ by: 'BobbyFilm' }), 'official');
  assert.equal(assetSourceOf({ by: 'alice' }), 'community');
  assert.deepEqual(assetSourcesIn({ official: 2, community: 1 }), ['official', 'community']);
  assert.deepEqual(assetSourcesIn({ mine: 1, community: 0 }), ['mine']);
  assert.deepEqual(assetSourcesIn({}), []);
});

test('files of this computer appear under the files class and the mine source, beside official and Community things', () => {
  const mine = [{ id: 'saved/shot.mp4', name: 'Film shot', path: 'saved/shot.mp4' }, { id: 'saved/notes.txt', name: 'Notes', path: 'saved/notes.txt' }];
  const hits = searchAssets(ITEMS, { ...base, query: 'film', mine });
  assert.deepEqual(hits.mineItems.map((f) => f.path), ['saved/shot.mp4']);
  assert.deepEqual(hits.classes, { effects: 3, files: 1 });
  assert.deepEqual(hits.sources, { official: 2, community: 1, mine: 1 });
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', source: 'mine', mine }).mineItems.map((f) => f.path), ['saved/shot.mp4']);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', source: 'mine', mine }).items, []);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', category: 'effects', mine }).mineItems, []);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', category: 'files', mine }).mineItems.map((f) => f.path), ['saved/shot.mp4']);
  assert.deepEqual(searchAssets(ITEMS, { ...base, query: 'film', favorites: true, favoriteIds: ['saved/shot.mp4'], mine }).mineItems.map((f) => f.path), ['saved/shot.mp4']);
  assert.equal(searchAssets(ITEMS, { ...base, query: 'film', favorites: true, favoriteIds: ['saved/shot.mp4'], mine }).favorites, 1);
});

test('a search with no match is empty, and a blank query finds everything listed under the filters', () => {
  const none = searchAssets(ITEMS, { ...base, query: 'zzz-nothing' });
  assert.deepEqual(none.items, []);
  assert.deepEqual(none.classes, {});
  assert.deepEqual(none.sources, {});
  assert.equal(none.favorites, 0);
  assert.ok(matchesAsset(ITEMS[0]!, '  '));
  const everything = searchAssets(ITEMS, { ...base, query: '' });
  assert.ok(everything.items.length > 0);
  assert.ok(everything.items.every((it) => it.id !== 'text/text' && it.id !== 'filters/removed' && it.id !== 'filters/hidden-pack'));
});

test('two callers asking for the same search at once share one request; a settled or failed one runs again', async () => {
  const running = new Map<string, Promise<string>>();
  let calls = 0;
  let finish!: (value: string) => void;
  const load = () => { calls += 1; return new Promise<string>((done) => { finish = done; }); };
  const a = onceShared(running, '/search?q=bag', load);
  const b = onceShared(running, '/search?q=bag', load);
  assert.equal(a, b);
  assert.equal(calls, 1);
  /* another search runs beside it */
  const other = onceShared(running, '/search?q=pack', () => { calls += 1; return Promise.resolve('other'); });
  assert.equal(calls, 2);
  assert.equal(await other, 'other');
  finish('bags');
  assert.equal(await a, 'bags');
  assert.equal(running.size, 0);
  /* asked again after it settled, it asks again */
  const again = onceShared(running, '/search?q=bag', () => { calls += 1; return Promise.resolve('second'); });
  assert.equal(await again, 'second');
  assert.equal(calls, 3);
  /* a failed one is forgotten too, so the next ask retries */
  const failed = onceShared(running, '/search?q=boom', () => Promise.reject(new Error('offline')));
  await assert.rejects(failed, /offline/);
  assert.equal(running.size, 0);
  assert.equal(await onceShared(running, '/search?q=boom', () => Promise.resolve('ok')), 'ok');
});

test('built-in brand kits give the brand class real, searchable looks with a grade and a preview filter', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const index = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../library/index.json', import.meta.url)), 'utf8'));
  const kits = (index.items ?? []).filter((it: LibraryItem) => it.cat === 'brand');
  assert.ok(kits.length >= 3, 'the built-in library ships real brand kits');
  for (const kit of kits) {
    assert.equal(kit.kind, 'look');
    assert.ok(kit.grade && kit.filter, 'each kit has a grade for video and a preview filter');
    assert.ok(kit.name['zh-CN'] && kit.name.en, 'each kit is named in Chinese and English');
    assert.equal(libraryDragItem(kit, kit.name.en)?.apply, 'look', 'a kit can be dragged onto a clip and undone');
  }
  const hits = searchAssets(kits as LibraryItem[], { query: '黑金', category: 'brand' });
  assert.equal(hits.items.length, 1);
  assert.equal(hits.items[0]!.id, 'brand/luxury-noir');
  assert.equal(hits.classes.brand, 1);
});
