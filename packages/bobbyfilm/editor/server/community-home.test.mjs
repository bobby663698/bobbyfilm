import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readExamples, readFeatured, readNews } from './examples.mjs';

test('the Editor reads the six homepage shelves without a banner and preserves the old pins', () => {
  const homeItems = {
    posts: ['tutorial:mira/editing', 'tutorial:mira/lighting'], films: ['example:mira/night'],
    plugins: ['skill:mira/editor'], skills: ['skill:mira/cut'], assets: ['asset:sound/rain', 'pack:mira/loops'], creators: ['mira'],
  };
  const featured = readFeatured({ featured: { homeItems, pins: ['tutorial:mira/old'] } });
  assert.deepEqual(featured.homeItems, homeItems);
  assert.deepEqual(featured.pins, ['mira/old']);
  assert.equal(readFeatured({ featured: { homeItems: { skills: ['example:mira/night'] } } }).homeItems, undefined);
});

test('the banner keeps the first six distinct preferences for films, posts, plugins, skills and assets', () => {
  const hero = [
    'tutorial:mira/editing', 'pack:mira/loops', 'example:mira/night', 'skill:mira/editor', 'skill:mira/cut', 'asset:sound/rain',
  ];
  const films = ['example:mira/dawn'];
  const picks = [null, hero[0], 'mira', 'creator:mira', hero[1], 'benchmark', hero[0], ...hero.slice(2), 'example:mira/seventh'];
  assert.deepEqual(readFeatured({ featured: { homeItems: { hero: picks, films } } }).homeItems, { hero, films });
});

test('an empty or malformed banner leaves homepage selection to the client', () => {
  for (const hero of [[], 'example:mira/night', [123, {}, 'mira', 'example:mira.night', 'tutorial:mira/bad slug', 'pack:mira/']]) {
    assert.equal(readFeatured({ featured: { homeItems: { hero } } }).homeItems, undefined);
  }
});

test('the entire feed head is available, with the first ten valid placements in the published order', () => {
  const examples = Array.from({ length: 101 }, (_, i) => ({
    owner: 'mira', name: `film-${i}`, title: `Film ${i}`, via: 'bobbyfilm', hosted: { manifest: 'a'.repeat(64) },
  }));
  const films = examples.slice(-11).reverse().map(f => `example:mira/${f.name}`);
  const index = { examples, featured: { homeItems: { films } }, more: { head: 100, examples: 120 } };
  assert.deepEqual(readExamples(index).map(f => f.id), examples.map(f => 'mira.' + f.name));
  assert.deepEqual(readFeatured(index).homeItems?.films, films.slice(0, 10));
});

test('a film keeps its real tags and licence; news keeps only the activity details the service listed', () => {
  const films = readExamples({ examples: [{ owner: 'mira', name: 'luxury', title: 'Luxury', via: 'bobbyfilm', hosted: { manifest: 'a'.repeat(64) }, tags: ['奢侈品', '品牌管理'], license: 'CC-BY-4.0' }] });
  assert.deepEqual(films[0].tags, ['奢侈品', '品牌管理']);
  assert.equal(films[0].license, 'CC-BY-4.0');
  const news = readNews({ news: [
    { id: '2026-12-25-week-1', title: { en: 'Week 1' }, text: { en: 'Make a film' }, from: '2026-12-25', until: '2026-12-31',
      activity: { reward: { en: '8 winners' }, join: { en: 'Share a film' }, injected: { en: 'ignored' } } },
    { id: '2026-12-01-past', title: { en: 'Past' }, from: '2026-12-01', until: '2026-12-02' },
  ] }, '2026-12-28');
  assert.equal(news.length, 1);
  assert.equal(news[0].from, '2026-12-25');
  assert.equal(news[0].until, '2026-12-31');
  assert.deepEqual(news[0].activity, { reward: { en: '8 winners' }, join: { en: 'Share a film' } });
});
