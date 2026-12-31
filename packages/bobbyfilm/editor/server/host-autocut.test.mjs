import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HOST_AUTOCUT_FILE, groupAssets, planRoughCut, detectRoughCutsFromMedia, mapCaptionTime, crossCheckCaptions,
  parseCaptionCues, planCaptionProofread, proofreadCaptionsFromFiles, findCaptionFiles,
  planHostLook, planHostAudio, planProductInsert, planDeliveryCheck, readHostAutocut, hostAutocutRoute,
} from './host-autocut.mjs';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const t = () => ({ status: 200, body: null, setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); return this; } });

test('grouping keeps 0759/0760 independent and traceable, merges only on real evidence', () => {
  const out = groupAssets([
    { id: '0759', file: '0759.mp4', product: 'A', language: 'zh', recordedAt: '2026-12-08T10:00:00Z', transcript: '这款包容量很大可以装下手机', standalone: true },
    { id: '0760', file: '0760.mp4', product: 'A', language: 'zh', recordedAt: '2026-12-08T10:01:00Z', transcript: '这款包容量很大可以装下手机', standalone: true },
    { id: '0761', file: '0761.mp4', product: 'A', language: 'zh', recordedAt: '2026-12-08T10:02:00Z', transcript: '这款包容量很大可以装下手机' },
    { id: '0762', file: '0762.mp4', product: 'A', language: 'zh', recordedAt: '2026-12-08T10:02:30Z', transcript: '这款包容量很大可以装下手机' },
    { id: '0763', file: '0763.mp4', product: 'B', language: 'zh', recordedAt: '2026-12-08T10:02:45Z', transcript: '这款包容量很大可以装下手机' },
  ]);
  assert.equal(out.ok, true);
  assert.equal(out.groups.length, 4, 'standalone 0759/0760 and B-product stay separate; 0761+0762 merge');
  assert.deepEqual(out.groups[0].members, ['0759']);
  assert.deepEqual(out.groups[1].members, ['0760']);
  assert.ok(out.groups[2].members.includes('0761') && out.groups[2].members.includes('0762'));
  assert.equal(out.groups[2].review, true);
  assert.ok(out.suggestions.some((s) => s.action === 'keep-separate' && s.targets.includes('0759')));
  assert.ok(out.groups.every((g) => g.sources.length === g.members.length));
  assert.equal(out.traceability.sourceMediaUntouched, true);
});

test('rough cut keeps complete Q&A and silent body display, marks doubts review, never destroys source', () => {
  const out = planRoughCut([
    { id: 'a', file: 'a.mp4', startMs: 0, endMs: 900, category: 'slate', reason: '开拍口令', confidence: 0.98,
      context: { userConfirmedSlate: true } },
    { id: 'b', file: 'a.mp4', startMs: 900, endMs: 3000, category: 'pause', reason: '口播回答', confidence: 0.99, context: { completeQuestion: true, correctAnswer: true } },
    { id: 'c', file: 'a.mp4', startMs: 3000, endMs: 5200, category: 'pause', reason: '无口播上身展示', confidence: 0.99, context: { upperBodyDisplay: true, showsRatio: true } },
    { id: 'd', file: 'a.mp4', startMs: 5200, endMs: 6500, category: 'retake', reason: '疑似改口', confidence: 0.61 },
  ]);
  assert.equal(out.summary.remove, 1);
  assert.equal(out.summary.keep, 2);
  assert.equal(out.summary.review, 1);
  assert.equal(out.points.find((p) => p.id === 'a').action, 'remove');
  assert.equal(out.points.find((p) => p.id === 'b').action, 'keep');
  assert.equal(out.points.find((p) => p.id === 'c').action, 'keep');
  assert.equal(out.points.find((p) => p.id === 'd').keepByDefault, true);
  assert.ok(out.points.every((p) => p.undoable && !p.destructive));
  assert.equal(mapCaptionTime(out.points, ['a'], 1200), 300, 'captions after an accepted removal shift back');
  assert.equal(mapCaptionTime(out.points, [], 1200), 1200, 'unaccepted points do not move captions');
});

test('caption cross-check flags numbers, amounts, years, negations and glossary without guessing', () => {
  const out = crossCheckCaptions({
    txt: '这款包三千八百元，2025年新款，不是小号',
    glossary: ['经典款'],
    recognized: [
      { start: 0, end: 2, text: '这款包三千八佰元' },
      { start: 2, end: 4, text: '2025年新款，不是小号，经典款' },
      { start: 4, end: 5, text: '' },
    ],
  });
  assert.equal(out.cues[0].status, 'review');
  assert.ok(out.cues[0].issues.some((i) => i.type === 'amount' || i.type === 'number'));
  assert.equal(out.cues[1].status, 'review', 'glossary term absent from TXT is flagged, not guessed');
  assert.ok(out.cues[1].issues.some((i) => i.type === 'glossary'));
  assert.equal(out.cues[2].status, 'empty');
  assert.equal(out.pending, 3);
  assert.equal(crossCheckCaptions({ txt: '2025年新款，不是小号', recognized: [{ start: 0, end: 1, text: '2025年新款，不是小号' }] }).cues[0].status, 'ok');
  assert.equal(out.originalWordingPreserved, true);
});

test('look, audio, product and delivery checks respect guardrails and evidence boundary', () => {
  const look = planHostLook({ skin: { l: 60, a: 12 }, bag: { l: 45, a: 5 }, exposure: 0.2 }, { beautyStrength: 0.9, stabilize: true });
  assert.ok(look.beauty.strength <= 0.15);
  assert.equal(look.guardrails.openingQuestionKeepHost, true);
  assert.equal(look.guardrails.forcedBagInsert, false);
  assert.equal(look.adjust.stabilization, true);

  const audio = planHostAudio({ spans: [[0.2, 3.4], [4.1, 8.0]], duration: 10 }, { fadeOutSec: 0.9 });
  assert.deepEqual(audio.tracks, ['voice', 'music', 'sfx']);
  assert.equal(audio.speechSpans, 2);
  assert.ok(audio.music.duckingKeys.length >= 6, 'two speech spans must produce ducking keyframes');
  assert.ok(audio.music.duckingKeys.some((k) => k[1] < 1), 'music must actually duck during speech');
  assert.equal(audio.music.fadeOutSec, 0.9);
  const objects = planHostAudio({ spans: [{ from: 0.2, to: 3.4 }, { from: 4.1, to: 8.0 }], duration: 10 });
  assert.deepEqual(objects.music.duckingKeys, audio.music.duckingKeys);

  const products = planProductInsert({
    transcript: '看这个五金和包扣',
    research: [
      { id: 'p1', source: '项目内实拍-01', purpose: '本件五金特写', kind: 'this_item', cropKey: 'crop-a', keyword: '五金' },
      { id: 'p2', source: '项目内实拍-01', purpose: '充当另一角度', kind: 'same_model_other', cropKey: 'crop-a', keyword: '包扣' },
      { id: 'p3', source: '', purpose: '网络图片', kind: 'unconfirmed' },
    ],
  });
  assert.equal(products.inserts.length, 1);
  assert.equal(products.inserts[0].insertAt > 0, true);
  assert.equal(products.rejected.length, 2, 'duplicate crop and missing source are rejected');

  const delivery = planDeliveryCheck({
    items: [
      { id: 'f1', kind: 'exposure', file: 'a.mp4', startMs: 1200, endMs: 1800, evidence: 'frame-sample' },
      { id: 'f2', kind: 'abrupt_cut', file: 'b.mp4', startMs: 3000, endMs: 3200, evidence: null },
    ],
    unrunChecks: ['主观听音'],
  });
  assert.equal(delivery.findings[0].status, 'flagged');
  assert.equal(delivery.findings[1].status, 'pending');
  assert.equal(delivery.pending, 2);
  assert.ok(delivery.unrunChecks.includes('主观听音'));
});

test('route persists stage results and keeps rough-cut decisions undoable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-host-autocut-'));
  try {
    const req = { method: 'POST', body: null, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({
      stage: 'all',
      input: {
        group: [{ id: '0759', file: '0759.mp4', product: 'A', standalone: true }],
        'rough-cut': [{ id: 'a', startMs: 0, endMs: 900, category: 'slate', confidence: 0.98 }],
        captions: { txt: '你好', recognized: [{ start: 0, end: 1, text: '你好' }] },
      },
    })); } };
    const res = t();
    assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.result['rough-cut'].points.length, 1);

    const saved = await readHostAutocut(dir);
    assert.equal(saved.ok, true);
    assert.equal(saved.doc.version, 1);
    assert.equal(typeof (await readFile(join(dir, HOST_AUTOCUT_FILE), 'utf8')), 'string');

    const req2 = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ planId: res.body.planId, pointId: 'a', decision: 'accept' })); } };
    const res2 = t();
    assert.equal(await hostAutocutRoute(req2, res2, dir, 'host-autocut/decision'), true);
    assert.equal(res2.body.decisions.a, 'accept');
    assert.equal(res2.body.undoable, true);

    const req3 = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ planId: res.body.planId, pointId: 'a', decision: 'undo' })); } };
    const res3 = t();
    assert.equal(await hostAutocutRoute(req3, res3, dir, 'host-autocut/decision'), true);
    assert.equal(res3.body.decisions.a, 'undo');

    const req4 = { method: 'GET' };
    const res4 = t();
    assert.equal(await hostAutocutRoute(req4, res4, dir, 'host-autocut'), true);
    assert.equal(res4.body.doc.decisions.a, 'undo');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('single-stage routes accept wrapped payloads and 0759/0760 are recognised as independent without pre-filled answers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-host-step-'));
  try {
    const post = async (body) => {
      const res = t();
      const req = { method: 'POST', url: '/api/host-autocut', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
      assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
      return res.body;
    };
    const grouped = await post({
      stage: 'group',
      input: {
        items: [
          { id: '0759', file: '05_0759_Lady Dior_名字的来历.mp4', language: 'en', durationMs: 14667, cueCount: 7,
            firstCue: { start: 0, text: "There's no doubt" }, lastCue: { end: 14160, text: 'So iconic.' },
            transcript: "There's no doubt this is one of the most iconic bag from Christian Dior, right? Lady Dior, named after our Princess Diana." },
          { id: '0760', file: '06_0760_Lady Dior_尺寸与取物.mp4', language: 'en', durationMs: 37200, cueCount: 17,
            firstCue: { start: 0, text: 'And you know what?' }, lastCue: { end: 37200, text: "That's great." },
            transcript: 'And you know what? With this super classic bag, come with different material, different size, different color, right? This is the most classic one with gold hardware and lambskin.' },
        ],
      },
    });
    assert.equal(grouped.ok, true);
    assert.equal(grouped.result.groups.length, 2, '0759/0760 become independent without a pre-filled standalone flag');
    assert.ok(grouped.result.groups.every((g) => g.standalone === true));
    assert.ok(grouped.result.groups.every((g) => g.role === '独立成片'));

    const cut = await post({
      stage: 'rough-cut',
      input: { suggestions: [{ id: 'a', startMs: 0, endMs: 900, category: 'slate', confidence: 0.98,
        context: { userConfirmedSlate: true } }] },
    });
    assert.equal(cut.ok, true);
    assert.equal(cut.result.points.length, 1);
    assert.equal(cut.result.points[0].action, 'remove');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('waste spans are detected from a real source video with measured timecodes', async () => {
  const { spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'bf-host-media-'));
  try {
    const file = join(dir, 'with-silence.mp4');
    const ffmpeg = ffmpegBin();
    const run = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=red:s=160x90:r=10:d=1',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=1',
      '-filter_complex', '[0:v][1:a]concat=n=1:v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]', file], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(run.stderr || 'ffmpeg failed');
    const found = detectRoughCutsFromMedia(file, { ffmpeg });
    assert.equal(found.ok, true);
    assert.ok(found.suggestions.length >= 1, 'real silence is detected');
    const plan = planRoughCut(found.suggestions);
    assert.equal(plan.points.length, found.suggestions.length);
    assert.ok(plan.points.every((p) => p.endMs > p.startMs && p.undoable && !p.destructive));
    /* The single stage route detects waste spans from the real file when no suggestions are supplied. */
    const res = t();
    const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ stage: 'rough-cut', input: { file: 'assets/with-silence.mp4' } })); } };
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(join(dir, 'assets/with-silence.mp4'), await readFile(file));
    assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
    assert.ok(res.body.result.detectedFromMedia.suggestions.length >= 1);
    assert.ok(res.body.result.points.length >= 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('accepting a rough cut edits the real film, shifts VTT cues, restores on undo and queues export', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-host-apply-'));
  try {
    const originalFilm = '<!doctype html><html><body><section>\n'
      + '  <video id="v1" src="assets/a.mp4#t=0,10"></video>\n'
      + '  <video id="v2" src="assets/b.mp4#t=0,5" at="10"></video>\n'
      + '</section><track kind="captions" src="captions/a.vtt"></body></html>\n';
    const originalVtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nA\n\n00:00:11.000 --> 00:00:13.000\nB\n';
    await mkdir(join(dir, 'assets'));
    await writeFile(join(dir, 'assets/a.mp4'), 'a');
    await writeFile(join(dir, 'assets/b.mp4'), 'b');
    await writeFile(join(dir, 'bobbyfilm.html'), originalFilm);
    await mkdir(join(dir, 'captions'));
    await writeFile(join(dir, 'captions/a.vtt'), originalVtt);
    const post = async (body, hooks) => {
      const res = t();
      const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
      assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut', hooks), true);
      return res.body;
    };
    const { planId } = await post({ stage: 'rough-cut', input: { suggestions: [
      { id: 'a', startMs: 1000, endMs: 3000, category: 'slate', reason: '开拍口令', confidence: 0.98,
        context: { userConfirmedSlate: true } },
      { id: 'b', startMs: 4000, endMs: 5000, category: 'pause', reason: '口播回答', confidence: 0.99,
        context: { completeQuestion: true, correctAnswer: true } },
    ] } });

    let queued = 0;
    const decision = async (pointId, d, hooks) => {
      const res = t();
      const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ planId, pointId, decision: d })); } };
      assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut/decision', hooks), true);
      return res.body;
    };
    const accepted = await decision('a', 'accept', { queueExport: async () => { queued += 1; return 'job-1'; } });
    assert.equal(accepted.applied.filmChanged, true);
    assert.equal(accepted.applied.removedMs, 2000);
    assert.equal(accepted.exportJobId, 'job-1');
    assert.equal(queued, 1);
    const edited = await readFile(join(dir, 'bobbyfilm.html'), 'utf8');
    assert.match(edited, /#t=0,1/);
    assert.match(edited, /#t=3,10/);
    assert.match(edited, /at="1"/);
    assert.match(edited, /at="8"/);
    assert.equal((edited.match(/<video\b/g) ?? []).length, (edited.match(/<\/video>/g) ?? []).length);
    const shifted = await readFile(join(dir, 'captions/a.vtt'), 'utf8');
    assert.match(shifted, /00:00:00\.000 --> 00:00:01\.000/);
    assert.match(shifted, /00:00:09\.000 --> 00:00:11\.000/);

    /* Accepting again is idempotent: rebuilt from the original snapshot, not cut twice or exported twice. */
    await decision('a', 'accept', { queueExport: async () => { queued += 1; return 'job-2'; } });
    assert.equal(await readFile(join(dir, 'bobbyfilm.html'), 'utf8'), edited);
    assert.equal(queued, 1);

    /* Undo restores the original film and caption times. */
    const undone = await decision('a', 'undo');
    assert.equal(undone.applied.filmChanged, true);
    assert.equal(await readFile(join(dir, 'bobbyfilm.html'), 'utf8'), originalFilm);
    assert.equal(await readFile(join(dir, 'captions/a.vtt'), 'utf8'), originalVtt);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('caption proofreading parses real VTT/SRT/GBK, never compares a caption with itself, and flags missing sentences', async () => {
  const vtt = 'WEBVTT\n\n00:00:00.500 --> 00:00:02.000\n这款包三千八佰元，不是小号\n\n00:00:02.000 --> 00:00:04.000\n2025年新款，经典款容量很大\n';
  const srt = '1\n00:00:00,500 --> 00:00:02,000\n这款包三千八佰元\n\n2\n00:00:02,000 --> 00:00:04,000\n不是小号\n';
  assert.equal(parseCaptionCues(vtt).length, 2);
  assert.equal(parseCaptionCues(vtt)[0].start, 0.5);
  assert.equal(parseCaptionCues(srt)[1].text, '不是小号');

  const dir = await mkdtemp(join(tmpdir(), 'bf-caption-proof-'));
  try {
    await mkdir(join(dir, 'captions'), { recursive: true });
    await writeFile(join(dir, 'captions', '0759.vtt'), vtt, 'utf8');
    await writeFile(join(dir, 'captions', '0759.srt'), srt, 'utf8');
    await writeFile(join(dir, 'script.txt'), '这款包三千八百元，不是小号。2025年新款，经典款容量很大。今天下单送小礼物。\n', 'utf8');
    await writeFile(join(dir, 'gbk.txt'), Buffer.from([0xC4, 0xE3, 0xBA, 0xC3]));

    const files = await findCaptionFiles(dir);
    assert.ok(files.includes('captions/0759.vtt') && files.includes('script.txt'));
    assert.equal((await proofreadCaptionsFromFiles(dir)).captionPath, 'captions/0759.vtt');

    const checked = await proofreadCaptionsFromFiles(dir, { captionPath: 'captions/0759.vtt', txtPath: 'script.txt', glossary: ['经典款'] });
    assert.equal(checked.ok, true);
    assert.equal(checked.captionEncoding, 'utf-8');
    assert.equal(checked.textEncoding, 'utf-8');
    assert.equal(checked.independent, true);
    assert.equal(checked.provenance, 'user-txt:script.txt');
    assert.equal(checked.cues[0].status, 'review', 'amount disagreement is flagged, never corrected by guessing');
    assert.ok(checked.cues[0].issues.some((i) => i.type === 'amount' || i.type === 'number'));
    assert.equal(checked.missingSentences.length, 1, 'sentence absent from captions is reported for listening review');
    assert.match(checked.missingSentences[0].text, /小礼物/);
    assert.equal(checked.originalCaptionFileUntouched, true);
    assert.equal(await readFile(join(dir, 'captions', '0759.vtt'), 'utf8'), vtt);

    const gbk = await proofreadCaptionsFromFiles(dir, { captionPath: 'captions/0759.srt', txtPath: 'gbk.txt' });
    assert.equal(gbk.textEncoding, 'gbk');
    assert.equal(gbk.scriptText, '你好');

    const noScript = await proofreadCaptionsFromFiles(dir, { captionPath: 'captions/0759.vtt' });
    assert.equal(noScript.independent, false);
    assert.equal(noScript.provenance, 'no-independent-script');
    assert.ok(noScript.cues.every((c) => c.status !== 'ok'), 'no self-comparison false pass');
    assert.equal(noScript.missingSentences.length, 0);

    const selfPath = await proofreadCaptionsFromFiles(dir, { captionPath: 'captions/0759.vtt', txtPath: 'captions/0759.vtt' });
    assert.equal(selfPath.selfComparisonRejected, true);
    assert.equal(selfPath.independent, false);
    const selfText = await proofreadCaptionsFromFiles(dir, { txt: parseCaptionCues(vtt).map((c) => c.text).join(' ') });
    assert.equal(selfText.selfComparisonRejected, true);
    assert.equal(selfText.independent, false);
    assert.equal(planCaptionProofread({ cues: parseCaptionCues(vtt) }).independent, false);

    const res = t();
    const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({
      stage: 'caption-proofread', input: { captionPath: 'captions/0759.vtt', txtPath: 'script.txt' },
    })); } };
    assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
    assert.equal(res.status, 200);
    assert.equal(res.body.result.captionPath, 'captions/0759.vtt');
    assert.equal((await readHostAutocut(dir)).doc.result['caption-proofread'].pending, res.body.result.pending);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('opening slate is review-only unless human-confirmed, and review-suggestions binds version hash without auto-cut', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'bf-review-advisor-'));
  try {
    await mkdir(join(dir, 'captions'), { recursive: true });
    await writeFile(join(dir, 'captions/a.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nThere is no doubt.\n\n00:00:01.000 --> 00:00:01.180\nです。\n');
    const post = async (body) => {
      const res = t();
      const req = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
      assert.equal(await hostAutocutRoute(req, res, dir, 'host-autocut'), true);
      return res.body;
    };
    const auto = await post({ stage: 'rough-cut', input: { suggestions: [
      { id: 'opening', startMs: 0, endMs: 2000, category: 'slate', reason: '疑似口令', confidence: 0.98 },
      { id: 'burst', startMs: 200, endMs: 380, category: 'slate', reason: '声学孤立短声', confidence: 0.8,
        evidence: 'ffmpeg:rms-burst', context: { autoDetectedBurst: true } },
    ] } });
    assert.ok(auto.result.points.every((p) => p.action === 'review'), 'no auto-remove on opening flags');

    const layout = await post({ stage: 'cue-layout', input: { captionPath: 'captions/a.vtt' } });
    assert.equal(layout.ok, true);
    assert.equal(layout.result.allowAutoCut, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('screening compareVersions uses real action anchors and deletion spans, not only total duration ratio', async () => {
  const { compareVersions } = await import('./screening.mjs');
  const original = { id: 'v5', durationMs: 14667, anchors: [
    { label: 'A', atMs: 3200 }, { label: 'B', atMs: 9100 }, { label: 'C', atMs: 14000 }] };
  const modified = { id: 'v6', durationMs: 12667, anchors: [
    { label: 'A', atMs: 3200 }, { label: 'B', atMs: 7100 }, { label: 'C', atMs: 12000 }] };
  const c = compareVersions(original, modified);
  assert.equal(c.alignment, 'anchors');
  assert.equal(c.mapPosition(9100), 7100);
  assert.notEqual(c.mapPosition(9100), Math.round(9100 * 12667 / 14667));
  const s = compareVersions({ id: 'v5', durationMs: 14667 }, { id: 'v6', durationMs: 12667, deletedSpans: [[5000, 7000]] });
  assert.equal(s.alignment, 'deleted-spans');
  assert.equal(s.mapPosition(9100), 7100);
});
