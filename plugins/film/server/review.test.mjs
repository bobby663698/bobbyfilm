// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULE_VERSION, outputHash, findingId, filmFindings, soundFindings,
  makeReport, appliesTo, markFinding, collect,
} from './review.mjs';

const HASH = 'a'.repeat(64);

test('filmFindings: watch seconds -> millisecond ranges, stable ids, pending status', () => {
  const seen = [
    { kind: 'dark', from: 8, to: 8.5, detail: 'near black' },
    { kind: 'still', from: 3, to: 9, detail: 'the picture hardly changes' },
    { kind: 'flash', from: 1.2, to: 1.3, detail: 'white flash' },
  ];
  const out = filmFindings(seen, { hash: HASH });
  assert.equal(out.length, 3);
  const dark = out.find((f) => f.kind === 'dark');
  assert.deepEqual(dark.rangeMs, [8000, 8500]);
  assert.equal(dark.space, 'film');
  assert.equal(dark.severity, 'risk');
  assert.equal(dark.status, 'pending');
  assert.equal(dark.outputHash, HASH);
  assert.equal(dark.ruleVersion, RULE_VERSION);
  assert.equal(dark.findingId, findingId(HASH, RULE_VERSION, 'dark', 8000, 8500));
  const still = out.find((f) => f.kind === 'still');
  assert.equal(still.severity, 'info');
  assert.deepEqual(still.rangeMs, [3000, 9000]);
  /* same input -> same ids (dedup friendly) */
  assert.deepEqual(filmFindings(seen, { hash: HASH }).map((f) => f.findingId), out.map((f) => f.findingId));
});

test('soundFindings: silence is a sound risk, needs a human listen', () => {
  const out = soundFindings([{ from: 2, to: 4 }], { hash: HASH });
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, 'silence');
  assert.equal(out[0].space, 'sound');
  assert.deepEqual(out[0].rangeMs, [2000, 4000]);
  assert.equal(out[0].status, 'pending');
});

test('makeReport: detection does not imply watched/listened/evaluated/published', () => {
  const report = makeReport({ outputId: 'out-1', hash: HASH, findings: filmFindings([{ kind: 'dark', from: 0, to: 1 }], { hash: HASH }) });
  assert.deepEqual(report.checks, { watched: false, listened: false, evaluated: false, published: false });
  assert.equal(report.projectRev, null);
  assert.equal(report.outputHash, HASH);
});

test('A04: a finding can be marked as a design choice only on the same version and range', () => {
  const report = makeReport({ outputId: 'out-1', hash: HASH, findings: filmFindings([{ kind: 'still', from: 5, to: 11 }], { hash: HASH }) });
  const id = report.findings[0].findingId;
  const marked = markFinding(report, id, { status: 'design', reviewer: 'editor', note: 'intentional end card' });
  assert.equal(marked.findings[0].status, 'design');
  assert.equal(marked.findings[0].reviewer, 'editor');
  assert.equal(report.findings[0].status, 'pending'); // input not mutated
  /* a wrong finding id is refused */
  assert.throws(() => markFinding(report, 'nope', { status: 'design' }), (e) => e.code === 'NO_FINDING');
  /* a bad status is refused */
  assert.throws(() => markFinding(report, id, { status: 'published' }), (e) => e.code === 'BAD_STATUS');
});

test('A06: after a re-export the old report binds the old hash and is stale', () => {
  const report = makeReport({ outputId: 'out-1', hash: HASH, findings: filmFindings([{ kind: 'dark', from: 0, to: 1 }], { hash: HASH }) });
  assert.equal(appliesTo(report, HASH), true);
  const newHash = 'b'.repeat(64);
  assert.equal(appliesTo(report, newHash), false);
  /* the stale report still carries the old hash and its human marks, for comparison only */
  const marked = markFinding(report, report.findings[0].findingId, { status: 'design' });
  assert.equal(marked.outputHash, HASH);
  assert.equal(marked.findings[0].status, 'design');
  /* a different rule version also makes it stale */
  assert.equal(appliesTo(report, HASH, '2'), false);
});

test('A06: collect builds a fresh report from a changed file with fresh checks', async () => {
  let n = 0;
  const deps = {
    watch: async () => { n += 1; return [{ kind: 'dark', from: 0, to: 0.5, detail: 'near black' }]; },
    silence: async () => [{ from: 1, to: 2 }],
    probe: async () => ({ fps: 30, durationMs: 3000, width: 640, height: 360, hasAudio: true }),
  };
  const first = await collect({ file: new URL('./review.mjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), outputId: 'out-1', projectRev: 'rev-a' }, deps);
  assert.equal(first.outputHash.length, 64);
  assert.equal(first.findings.length, 2);
  assert.equal(first.projectRev, 'rev-a');
  assert.deepEqual(first.checks, { watched: false, listened: false, evaluated: false, published: false });
  assert.equal(n, 1);
});
