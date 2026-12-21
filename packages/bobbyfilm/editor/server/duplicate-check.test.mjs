// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dHash, hamming, normalizeLine, groupDuplicates, duplicateFindings, attachHashes, DUPLICATE_RULE } from './duplicate-check.mjs';

const img = (w, h, fn) => { const g = new Uint8Array(w * h); for (let i = 0; i < w * h; i += 1) g[i] = fn(i % w, Math.floor(i / w)); return g; };

test('D1: dHash is identical for the same frame and close for a similar one', () => {
  const a = dHash(img(9, 8, (x) => x * 30), 9, 8);
  const same = dHash(img(9, 8, (x) => x * 30), 9, 8);
  const other = dHash(img(9, 8, (x) => 255 - x * 30), 9, 8);
  assert.equal(a, same);
  assert.ok(hamming(a, same) === 0);
  assert.ok(hamming(a, other) > 0, 'a different pattern differs');
});

test('D2: normalizeLine ignores case and punctuation', () => {
  assert.equal(normalizeLine('Watch the Clasp, please!'), normalizeLine('watch the clasp please'));
  assert.equal(normalizeLine('包扣 特写'), normalizeLine('包扣特写'));
});

test('D3: exact duplicates grouped by whole-file hash only', () => {
  const groups = groupDuplicates({ assets: [
    { assetId: 'a', hash: 'X' }, { assetId: 'b', hash: 'X' }, { assetId: 'c', hash: 'Y' },
  ] });
  assert.equal(groups.exact.length, 1);
  assert.deepEqual(groups.exact[0].assets, ['a', 'b']);
  assert.equal(groups.similar.length, 0);
});

test('D4: similar picture frames are flagged but exact files are not duplicated twice', () => {
  const h = dHash(img(9, 8, (x, y) => (x * 30 + y * 5) % 256), 9, 8);
  const groups = groupDuplicates({
    assets: [
      { assetId: 'a', hash: 'X', dHash: h },
      { assetId: 'b', hash: 'Y', dHash: h },
    ],
    threshold: 8,
  });
  assert.equal(groups.similar.length, 1, 'same visual hash across different files is similar');
  assert.equal(groups.exact.length, 0);
});

test('D5: same line on different assets is a re-record, not on one asset twice', () => {
  const groups = groupDuplicates({
    assets: [{ assetId: 'a', hash: 'X' }, { assetId: 'b', hash: 'Y' }],
    lines: [
      { assetId: 'a', text: 'Open the clasp', startMs: 1000 },
      { assetId: 'b', text: 'open the clasp', startMs: 2000 },
      { assetId: 'a', text: 'Open the clasp', startMs: 5000 },
    ],
  });
  assert.equal(groups.rerecord.length, 1);
  assert.equal(new Set(groups.rerecord[0].takes.map((t) => t.assetId)).size, 2);
});

test('D6: findings stay pending, are recommendations only, carry rule and hash', () => {
  const groups = groupDuplicates({ assets: [{ assetId: 'a', hash: 'X' }, { assetId: 'b', hash: 'X' }] });
  const found = duplicateFindings(groups, { hash: 'out' });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'duplicate-exact');
  assert.equal(found[0].status, 'pending');
  assert.equal(found[0].ruleVersion, DUPLICATE_RULE);
  assert.equal(found[0].outputHash, 'out');
});

test('D7: attachHashes derives dHash from provided frames', () => {
  const g = img(9, 8, (x) => x * 30);
  const out = attachHashes([{ assetId: 'a', hash: 'X', gray: g, w: 9, h: 8 }]);
  assert.equal(out[0].dHash, dHash(g, 9, 8));
});
