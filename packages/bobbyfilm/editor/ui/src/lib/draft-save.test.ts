import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveDraftToStorage } from './draft-save.ts';

test('DS27: a storage full or disabled error is reported, not mistaken for a saved draft', () => {
  const kept = new Map<string, string>();
  const ok = saveDraftToStorage('draft:1', { title: 'A' }, { setItem: (k, v) => void kept.set(k, v) });
  assert.equal(ok, true);
  assert.equal(kept.get('draft:1'), '{"title":"A"}');
  const bad = saveDraftToStorage('draft:1', { title: 'B' }, { setItem: () => { throw new DOMException('QuotaExceededError'); } });
  assert.equal(bad, false);
  assert.equal(kept.get('draft:1'), '{"title":"A"}', 'the previous draft is not overwritten by a failed write');
});
