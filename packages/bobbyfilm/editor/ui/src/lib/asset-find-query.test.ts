import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeFindAnswer, sameFind, type FindAnswer, type FindQuery } from './asset-find-query.ts';

const answer = (query: string, offset: number, word: string): FindAnswer => ({
  query, appliedTerms: [query], speech: [{ text: word }], picture: [],
  total: { speech: 1, picture: 0 }, offset, limit: 50, indexed: 2,
});

test('DS16: a late response from an earlier keyword or project is discarded, and pages never mix conditions', () => {
  const q1: FindQuery = { id: 'P1', query: 'zipper', offset: 0, limit: 50 };
  const q2: FindQuery = { id: 'P1', query: 'clasp', offset: 0, limit: 50 };
  assert.equal(sameFind(q1, q2), false);
  assert.equal(mergeFindAnswer(null, answer('clasp', 0, 'clasp'), q1, { ...q2, id: 'P1' }), null, 'old keyword cannot fill the new search');

  const first = mergeFindAnswer(null, answer('zipper', 0, 'first'), q1, { ...q1 });
  assert.ok(first);
  const more: FindQuery = { id: 'P1', query: 'zipper', offset: 50, limit: 50 };
  const merged = mergeFindAnswer(first, answer('zipper', 50, 'second'), more, { ...more });
  assert.deepEqual(merged?.speech.map((s) => s.text), ['first', 'second']);
  assert.equal(mergeFindAnswer(first, answer('clasp', 50, 'other'), more, { ...more, query: 'clasp' }), null, 'load more cannot mix keywords');
  assert.equal(mergeFindAnswer(first, answer('zipper', 100, 'gap'), more, { ...more, offset: 100 }), null, 'a non-contiguous offset is refused');
});
