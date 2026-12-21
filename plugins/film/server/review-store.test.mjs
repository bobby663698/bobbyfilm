// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveReport, reportsOf, reviewFor, markOnLive, appendFindings } from './review-store.mjs';
import { makeReport, filmFindings, RULE_VERSION } from './review.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'review-store-'));
test.after(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });

const hashA = 'a'.repeat(64), hashB = 'b'.repeat(64);
const report = (hash, kind = 'dark') => makeReport({
  outputId: 'out-1', hash,
  findings: filmFindings([{ kind, from: 0, to: 1, detail: 'x' }], { hash }),
});

test('saveReport dedupes the same bytes and keeps human marks', async () => {
  const first = await saveReport(tmp, report(hashA));
  assert.equal(first.changed, true);
  const id = first.report.findings[0].findingId;
  await markOnLive(tmp, 'out-1', hashA, RULE_VERSION, id, { status: 'design', reviewer: 'me' });
  const again = await saveReport(tmp, report(hashA));
  assert.equal(again.changed, false);
  assert.equal(again.report.findings[0].status, 'design');
  assert.equal((await reportsOf(tmp, 'out-1')).length, 1);
});

test('A06: a re-export becomes a new run; old report is history, marks do not inherit', async () => {
  const fresh = await saveReport(tmp, report(hashB));
  assert.equal(fresh.changed, true);
  const { live, history } = await reviewFor(tmp, 'out-1', hashB, RULE_VERSION);
  assert.equal(live.outputHash, hashB);
  assert.equal(live.findings[0].status, 'pending'); // new file, no inherited design mark
  assert.equal(history.length, 1);
  assert.equal(history[0].outputHash, hashA);
  assert.equal(history[0].findings[0].status, 'design'); // old report keeps its own mark
});

test('markOnLive refuses a stale hash', async () => {
  const id = report(hashB).findings[0].findingId;
  await assert.rejects(() => markOnLive(tmp, 'out-1', 'c'.repeat(64), RULE_VERSION, id, { status: 'design' }), (e) => e.code === 'NO_REPORT');
});

test('appendFindings adds link hints once and keeps human marks intact', async () => {
  const base = report(hashB);
  const id = base.findings[0].findingId;
  await markOnLive(tmp, 'out-1', hashB, RULE_VERSION, id, { status: 'design', reviewer: 'me' });
  const link = { findingId: 'link-1', kind: 'link-said-not-shot', space: 'content', status: 'pending', rangeMs: [0, 0], evidence: { detail: 'check' } };
  const a = await appendFindings(tmp, 'out-1', hashB, RULE_VERSION, [link]);
  assert.equal(a.added, 1);
  const b = await appendFindings(tmp, 'out-1', hashB, RULE_VERSION, [link]);
  assert.equal(b.added, 0, 'a repeated link is not added twice');
  const live = (await reviewFor(tmp, 'out-1', hashB, RULE_VERSION)).live;
  assert.equal(live.findings.find((f) => f.findingId === id).status, 'design', 'the human mark survived');
  assert.ok(live.findings.some((f) => f.findingId === 'link-1'));
});
