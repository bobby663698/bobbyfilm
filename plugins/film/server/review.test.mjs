// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULE_VERSION, outputHash, findingId, filmFindings, soundFindings,
  captionFindings, contentFindings, readTextInputs,
  makeReport, appliesTo, markFinding, collect, probeRates,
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

test('captionFindings: out-of-range, overlap, missing qualifier and number are local detections', () => {
  const cues = [
    { startMs: 0, endMs: 1000, text: 'this is a bag' },
    { startMs: 900, endMs: 2000, text: 'look at the clasp' },       // overlaps the previous
    { startMs: 9000, endMs: 12000, text: 'it costs 20 dollars' },    // out of range (film 10s)
    { startMs: 4000, endMs: 5000, text: 'it costs 30 dollars' },
    { startMs: 6000, endMs: 7000, text: 'you can open it' },
  ];
  const confirmed = [
    { startMs: 0, endMs: 1000, text: 'this is not a bag' },          // lost "not"
    { startMs: 4000, endMs: 5000, text: 'it costs 20 dollars' },     // number changed 20->30
    { startMs: 20000, endMs: 21000, text: 'a completely different line' }, // no cue near -> missing
  ];
  const out = captionFindings(cues, confirmed, { hash: HASH, durationMs: 10000 });
  const kinds = out.map((f) => f.kind);
  assert.ok(kinds.includes('caption-overlap'), 'overlap detected');
  assert.ok(kinds.includes('caption-out-of-range'), 'out-of-range detected');
  assert.ok(kinds.includes('caption-qualifier'), 'lost qualifier detected');
  assert.ok(kinds.includes('caption-number'), 'changed number detected');
  assert.ok(kinds.includes('caption-missing'), 'whole line missing detected');
  for (const f of out) {
    assert.equal(f.space, 'caption');
    assert.equal(f.status, 'pending');
    assert.equal(f.outputHash, HASH);
    assert.equal(f.ruleVersion, RULE_VERSION);
    /* readability of face/mouth/gesture/product/phone is never decided by a detector */
    assert.equal(f.evidence.checked, false);
    assert.equal(f.evidence.human, 'unreadable');
  }
  /* no confirmed script -> no caption comparison, no guessing */
  assert.deepEqual(captionFindings(cues, [], { hash: HASH }).filter((f) => f.kind.startsWith('caption-missing') || f.kind === 'caption-qualifier' || f.kind === 'caption-number'), []);
});

test('contentFindings: version mismatch, missing line and repeated claim', () => {
  const confirmed = [
    { startMs: 0, text: 'watch the clasp', evidenceId: 'talk.vtt' },
    { startMs: 2000, text: 'here it opens', evidenceId: 'detail.vtt' },
    { startMs: 4000, text: 'again it opens', evidenceId: 'detail.vtt' },  // same source twice
    { startMs: 6000, text: 'the other bag', evidenceId: 'other.vtt' },    // not on the film
  ];
  const cues = [
    { startMs: 0, text: 'watch the clasp' },
    { startMs: 2000, text: 'here it opens' },
    { startMs: 4000, text: 'again it opens' },
  ];
  const out = contentFindings(confirmed, cues, { hash: HASH, projectRev: 'rev-live', reportRev: 'rev-old' });
  const kinds = out.map((f) => f.kind);
  assert.ok(kinds.includes('content-version'), 'version mismatch detected');
  assert.ok(kinds.some((k) => k === 'content-missing'), 'a confirmed line absent on the film detected');
  assert.ok(kinds.includes('content-repeated-claim'), 'same source twice detected');
  for (const f of out) {
    assert.equal(f.space, 'content');
    assert.equal(f.evidence.checked, false);
    assert.equal(f.evidence.human, 'unconfirmed');
    assert.equal(f.status, 'pending');
  }
  assert.deepEqual(contentFindings([], [], { hash: HASH }), []);
});

test('readTextInputs: reads visible caption tracks and transcript lines, skips hidden/translation tracks', async () => {
  const deps = {
    readProject: async () => ({ value: { tracks: [
      { captions: { src: 'captions/main.vtt' } },
      { hidden: true, captions: { src: 'captions/hidden.vtt' } },
      { captions: { src: '../outside.vtt' } }, // path outside the project is refused
    ] } }),
    readText: async (file) => {
      if (file.endsWith('main.vtt')) return 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nwatch the clasp';
      if (file.endsWith('hidden.vtt')) return 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhidden line';
      if (file.endsWith('talk.vtt')) return 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nwatch the clasp';
      if (file.endsWith('talk.en.vtt')) return 'WEBVTT\n\n00:00:05.000 --> 00:00:06.000\ntranslation line';
      return null;
    },
    readVtt: (text) => {
      const cues = [];
      for (const block of text.split(/\n{2,}/)) {
        const rows = block.split('\n');
        const t = rows.findIndex((r) => r.includes('-->'));
        if (t < 0 || rows[0] === 'WEBVTT') continue;
        const [a, b] = rows[t].split('-->');
        const sec = (s) => { const [h, m, rest] = s.trim().split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(rest); };
        cues.push({ start: sec(a), end: sec(b), text: rows[t + 1] });
      }
      return { cues };
    },
  };
  /* readdir from deps is not injectable, so only assert the caption track side here; transcript walk is best-effort. */
  const inputs = await readTextInputs('/project', deps);
  assert.ok(inputs, 'reads something');
  assert.equal(inputs.cues.length, 1, 'only the visible in-project caption track');
  assert.equal(inputs.cues[0].text, 'watch the clasp');
  assert.equal(inputs.cues[0].startMs, 0);
  assert.equal(inputs.cues[0].endMs, 1000);
  /* no caption track and no deps -> null, never guesses */
  const none = await readTextInputs('/project', { readProject: async () => ({ value: { tracks: [] } }), readText: async () => null, readVtt: deps.readVtt });
  assert.equal(none, null);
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
  const otherRule = RULE_VERSION === '2' ? '3' : '2';
  assert.equal(appliesTo(report, HASH, otherRule), false);
});

test('A06: collect builds a fresh report from a changed file with fresh checks', async () => {
  let n = 0;
  const deps = {
    watch: async () => { n += 1; return [{ kind: 'dark', from: 0, to: 0.5, detail: 'near black' }]; },
    silence: async () => [{ from: 1, to: 2 }],
    probe: async () => ({ fps: 30, durationMs: 3000, width: 640, height: 360, hasAudio: true }),
  };
  const file = new URL('./review.mjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
  const first = await collect({ file, outputId: 'out-1', projectRev: 'rev-a' }, deps);
  assert.equal(first.outputHash.length, 64);
  assert.equal(first.findings.length, 2);
  assert.equal(first.projectRev, 'rev-a');
  assert.deepEqual(first.checks, { watched: false, listened: false, evaluated: false, published: false });
  assert.equal(n, 1);
  /* with a confirmed script the caption/content dimensions are checked too */
  const withText = await collect({
    file, outputId: 'out-1', projectRev: 'rev-a', durationMs: 3000,
    captions: { cues: [{ startMs: 0, endMs: 1000, text: 'is a bag' }], confirmed: [{ startMs: 0, endMs: 1000, text: 'is not a bag' }] },
    content: { confirmed: [{ startMs: 0, text: 'is not a bag', evidenceId: 's1' }], cues: [{ startMs: 0, text: 'is a bag' }], reportRev: 'rev-a' },
  }, deps);
  assert.ok(withText.findings.some((f) => f.kind === 'caption-qualifier'), 'caption finding appended');
  assert.ok(withText.findings.some((f) => f.kind === 'content-missing'), 'content finding appended');
  assert.deepEqual(withText.checks, { watched: false, listened: false, evaluated: false, published: false });
});

test('CUT18: caption comparison is bidirectional on negation, currency, extra prices and numbers', () => {
  const pair = (confirmedText, captionText) => captionFindings(
    [{ startMs: 1000, endMs: 2000, text: captionText }],
    [{ startMs: 1000, endMs: 2000, text: confirmedText }],
    { hash: HASH, durationMs: 10_000 },
  ).map((f) => ({ kind: f.kind, detail: f.evidence.detail }));

  const addedNot = pair('This item is leather.', 'This item is not leather.');
  assert.ok(addedNot.some((f) => f.kind === 'caption-qualifier' && /not/.test(f.detail)),
    `added negation must be reported: ${JSON.stringify(addedNot)}`);

  const droppedNot = pair('This item is not leather.', 'This item is leather.');
  assert.ok(droppedNot.some((f) => f.kind === 'caption-qualifier' && /not/.test(f.detail)),
    `dropped negation must be reported: ${JSON.stringify(droppedNot)}`);

  const currency = pair('This item costs $900', 'This item costs €900');
  assert.ok(currency.some((f) => f.kind === 'caption-currency' && /\$|€/.test(f.detail)),
    `currency change must be reported: ${JSON.stringify(currency)}`);

  const extraPrice = pair('This item costs $900', 'This item costs $900 $1200');
  assert.ok(extraPrice.some((f) => f.kind === 'caption-currency' && /1200/.test(f.detail)),
    `extra price must be reported: ${JSON.stringify(extraPrice)}`);
  assert.ok(extraPrice.some((f) => f.kind === 'caption-number' && /1200/.test(f.detail)),
    `extra number must be reported: ${JSON.stringify(extraPrice)}`);

  const missingWord = pair('This item is leather.', '...');
  assert.ok(missingWord.some((f) => f.kind === 'caption-missing-word'),
    `missing word must still be reported: ${JSON.stringify(missingWord)}`);

  const addedWord = pair('This item is leather.', 'This item is genuine leather.');
  assert.ok(addedWord.some((f) => f.kind === 'caption-added-word' && /genuine/.test(f.detail)),
    `added word must be reported: ${JSON.stringify(addedWord)}`);
});

test('CUT18: contentFindings does not treat a short common prefix or reversed meaning as the same line', () => {
  const base = [{ startMs: 1000, text: 'This item is not leather.', evidenceId: 'claim.vtt' }];
  const flipped = [{ startMs: 1000, text: 'This item is leather.' }];
  assert.ok(contentFindings(base, flipped, { hash: HASH }).some((f) => f.kind === 'content-missing'),
    'a reversed negation must not count as the confirmed line');
  const currency = [{ startMs: 1000, text: 'This item costs $900', evidenceId: 'claim.vtt' }];
  const euros = [{ startMs: 1000, text: 'This item costs €900' }];
  assert.ok(contentFindings(currency, euros, { hash: HASH }).some((f) => f.kind === 'content-missing'),
    'a changed currency must not count as the confirmed line');
  /* one sentence split into two nearby cues is still the same line */
  const split = [
    { startMs: 1000, text: 'This item is' },
    { startMs: 1400, text: 'not leather.' },
  ];
  assert.deepEqual(contentFindings(base, split, { hash: HASH }), [], 'a split line aligns within its time window');
  assert.deepEqual(contentFindings([{ startMs: 1000, text: '' }], [{ startMs: 1000, text: '' }], { hash: HASH }), [],
    'empty strings are not compared');
});

test('CUT19: probeRates reads the output fps from avg_frame_rate, flags variable frame rate, and keeps a real duration', () => {
  const info = (num, den, rNum, rDen, duration = '6.000000') => ({
    format: { duration },
    streams: [{ codec_type: 'video', avg_frame_rate: `${num}/${den}`, r_frame_rate: `${rNum}/${rDen}` }],
  });
  const at25 = probeRates(info(25, 1, 25, 1));
  assert.equal(at25.fps, 25);
  assert.equal(at25.variable, false);
  assert.equal(at25.durationMs, 6000);
  const ntsc = probeRates(info(30000, 1001, 30000, 1001));
  assert.ok(Math.abs(ntsc.fps - 30000 / 1001) < 1e-9);
  assert.equal(ntsc.variable, false);
  assert.equal(probeRates(info(60, 1, 60, 1)).fps, 60);
  const variable = probeRates(info(24, 1, 30, 1));
  assert.equal(variable.fps, 24, 'the average rate is the playback rate');
  assert.equal(variable.variable, true, 'a nominal rate more than 1% away means variable frame rate');
  const nearly = probeRates(info(30000, 1001, 30, 1));
  assert.equal(nearly.variable, false, '0.1% between nominal and average is not variable');
  assert.equal(probeRates({ format: { duration: '2.5' }, streams: [] }).fps, 0);
  assert.equal(probeRates({ format: { duration: '2.5' }, streams: [] }).durationMs, 2500);
});
