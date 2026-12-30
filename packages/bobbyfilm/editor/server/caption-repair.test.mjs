// @ts-check
/** Regression tests for caption line-break preservation and RFC-4180 cross-line CSV parsing. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseCues, serializeCues, parseCsv, applyEvidenceCorrections } from './caption-repair.mjs';

const sha = (/** @type {Buffer | string} */ b) => createHash('sha256').update(b).digest('hex');
const lines = (/** @type {string} */ s) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '').trim().split(/\n\s*\n/)
  .map((x) => x.split('\n')).filter((x) => x.some((y) => y.includes('-->')))
  .map((x) => x.slice(x.findIndex((y) => y.includes('-->')) + 1));

test('all six original SRTs survive a no-edit parse/serialize round trip with line breaks intact', async () => {
  const evidence = JSON.parse(await readFile(
    'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-01/p0-03-caption-repair.json', 'utf8').then((t) => t.replace(/^\uFEFF/, '')));
  const digest = (/** @type {string} */ b) => createHash('sha256').update(b).digest('hex');
  let multiCues = 0;
  for (const r of evidence.repairs) {
    const input = await readFile(r.originalPath);
    assert.equal(digest(input), r.originalSha256);
    const raw = input.toString('utf8').replaceAll('\r', '').replace(/^\uFEFF/, '').trim();
    const before = lines(raw);
    const cues = parseCues(raw);
    assert.equal(cues.length, before.length, r.originalPath);
    multiCues += before.filter((x) => x.length > 1).length;
    const saved = serializeCues(cues).replaceAll('\r', '').trim();
    assert.deepEqual(lines(saved), before, r.originalPath + ' keeps every cue line break');
    assert.equal(sha(await readFile(r.originalPath)), r.originalSha256);
  }
  assert.ok(multiCues >= 50, 'the original set contains multi-line cues that were previously flattened');
});

test('evidence correction changes only the selected cue and keeps its line breaks', () => {
  const srt = '1\n00:00:00,000 --> 00:00:02,000\n这款包三千八佰元\n不是小号\n\n'
    + '2\n00:00:02,000 --> 00:00:04,000\n2025年新款\n经典款容量很大\n';
  const cues = parseCues(srt);
  assert.equal(cues[0].text, '这款包三千八佰元\n不是小号');
  const { cues: fixed, changes, unmatched } = applyEvidenceCorrections(cues, [
    { a: 0, b: 2, from: '三千八佰元', to: '三千八百元', evidence: 'independent listening' },
  ]);
  assert.equal(changes.length, 1);
  assert.equal(unmatched.length, 0);
  assert.equal(fixed[0].text, '这款包三千八百元\n不是小号');
  assert.equal(fixed[1].text, cues[1].text, 'other cues untouched');
  assert.equal(serializeCues(parseCues(serializeCues(fixed))), serializeCues(fixed));
});

test('parseCsv handles quoted commas, escaped quotes, quoted line breaks and CRLF', () => {
  const csv = '\uFEFF批次,片名,建议分行（空行分组）,备注\r\n'
    + '1,"0630, 黑色银扣","第一行\n第二行\n\n空行分组","说 ""三千八佰元"" 的地方"\r\n'
    + '2,0759,"单行","正常"\r\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]['片名'], '0630, 黑色银扣');
  assert.equal(rows[0]['建议分行（空行分组）'], '第一行\n第二行\n\n空行分组');
  assert.equal(rows[0]['备注'], '说 "三千八佰元" 的地方');
  assert.equal(rows[1]['片名'], '0759');
});
