// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkFindings, LINK_RULE } from './review-link.mjs';

test('L1: a said action with no nearby picture is flagged for human check', () => {
  const found = linkFindings({
    hash: 'h',
    wordHits: [{ text: 'Watch the clasp', sourceMs: [1000, 2500] }],
    pictureHits: [],
  });
  assert.ok(found.some((f) => f.kind === 'link-said-not-shot'));
  assert.ok(found[0].evidence.detail.includes('核对'));
});

test('L2: a nearby confirmed picture evidence suppresses the said-not-shot hint', () => {
  const found = linkFindings({
    hash: 'h',
    wordHits: [{ text: 'open the zipper', sourceMs: [1000, 2500] }],
    pictureHits: [{ manual: '拉链特写', action: 'open-zipper', sourceMs: [1200, 2600] }],
  });
  assert.equal(found.some((f) => f.kind === 'link-said-not-shot'), false);
});

test('L3: a non-same-item relation is flagged as a possible wrong item', () => {
  const found = linkFindings({
    hash: 'h',
    pictureHits: [{ itemId: 'bag-2', itemRelation: 'different-item', sourceMs: [3000, 4000] }],
  });
  assert.ok(found.some((f) => f.kind === 'link-wrong-item'));
});

test('L4: duplicates and caption occlusion are hints only, never auto-decided', () => {
  const found = linkFindings({
    hash: 'h',
    duplicates: [{ kind: 'similar', a: 'x', b: 'y' }],
    captionCues: [{ startMs: 1000, endMs: 2000, text: 'open the clasp' }],
  });
  assert.ok(found.some((f) => f.kind === 'link-duplicate'));
  assert.ok(found.some((f) => f.kind === 'link-caption-occlusion'));
  for (const f of found) {
    assert.equal(f.status, 'pending');
    assert.equal(f.ruleVersion, LINK_RULE);
    assert.equal(f.human, undefined);
    assert.equal(f.outputHash, 'h');
  }
});

test('L5: no evidence produces no findings (nothing is invented)', () => {
  assert.equal(linkFindings({ hash: 'h' }).length, 0);
});
