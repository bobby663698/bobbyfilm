import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCommunitySync, type SyncStorage } from './community-sync.ts';

const mem = (initial = ''): SyncStorage & { data: string } => {
  const o = { data: initial, getItem() { return this.data; }, setItem(_k: string, v: string) { this.data = v; } };
  return o;
};

test('a failed or broken check never advances the last successful sync time', () => {
  const s = mem();
  const sync = createCommunitySync(s);
  assert.deepEqual(sync.get(), { lastSuccessAt: null, lastFailureAt: null, error: null });
  sync.failure('offline', 1000);
  assert.deepEqual(sync.get(), { lastSuccessAt: null, lastFailureAt: 1000, error: 'offline' });
  sync.success(2000);
  assert.deepEqual(sync.get(), { lastSuccessAt: 2000, lastFailureAt: null, error: null });
  sync.failure('timeout', 3000);
  assert.equal(sync.get().lastSuccessAt, 2000, 'the last success stays where it was');
  assert.equal(sync.get().lastFailureAt, 3000);
  assert.equal(sync.get().error, 'timeout');
  sync.failure('bad data', 4000);
  assert.equal(sync.get().lastSuccessAt, 2000);
  sync.success(5000);
  assert.deepEqual(sync.get(), { lastSuccessAt: 5000, lastFailureAt: null, error: null });
  /* read back on the next start */
  assert.deepEqual(createCommunitySync(s).get(), { lastSuccessAt: 5000, lastFailureAt: null, error: null });
});

test('broken storage and subscribers behave', () => {
  const sync = createCommunitySync(mem('not json'));
  assert.equal(sync.get().lastSuccessAt, null);
  let calls = 0;
  const stop = sync.onChange(() => { calls += 1; });
  sync.success(10);
  sync.success(10);
  assert.equal(calls, 2);
  stop();
  sync.failure('offline', 20);
  assert.equal(calls, 2);
});

test('new films persist until seen, deduplicate and ignore first load, reordering and offline results', () => {
  const storage = mem();
  const sync = createCommunitySync(storage);
  sync.success(1, ['mia.one', 'mia.two']);
  assert.deepEqual(sync.get().unseenFilms, []);
  sync.success(2, ['mia.two', 'mia.one', 'mia.one']);
  assert.deepEqual(sync.get().unseenFilms, []);
  sync.success(3, ['mia.three', 'mia.three', 'mia.two']);
  sync.failure('offline', 4);
  const restarted = createCommunitySync(storage);
  assert.deepEqual(restarted.get().unseenFilms, ['mia.three']);
  restarted.success(5, ['mia.one', 'mia.three', 'mia.four']);
  assert.deepEqual(restarted.get().unseenFilms, ['mia.three', 'mia.four']);
  restarted.seen('mia.three');
  assert.deepEqual(restarted.get().unseenFilms, ['mia.four']);
  restarted.success(6, ['mia.four', 'mia.three']);
  assert.deepEqual(restarted.get().unseenFilms, ['mia.four']);
  restarted.seen();
  assert.deepEqual(createCommunitySync(storage).get().unseenFilms, []);
});
