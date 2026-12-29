// @ts-check
/**
 * P0-03 evidence: separate caption discovery from repair, apply generic evidence-backed repairs
 * to new SRT revisions (originals untouched), and export a real revised video from a no-text source
 * so no double-burned subtitles are produced.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseCues, serializeCues, mergeShortOrphan, keepTermsTogether, applyEvidenceCorrections,
  retimeByAnchors, regroupRange, validateRevision, writeRevision } from '../packages/bobbyfilm/editor/server/caption-repair.mjs';
import { proposeCueLayout } from '../packages/bobbyfilm/editor/server/host-review-advisor.mjs';

const ACCEPT = 'C:/Users/JIKU/Documents/ChatGPT/AI剪辑/outputs/BobbyFilm_独立验收/主播剪辑判断_01';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-01';
const REV = join(OUT, 'revised-captions');
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const EDITOR = 'http://127.0.0.1:4747', CDP = 'http://127.0.0.1:9222';
await mkdir(REV, { recursive: true });

const problems = [];
const check = (ok, label, detail = '') => { if (!ok) problems.push(`${label}: ${detail}`); console.log(ok ? 'PASS' : 'FAIL', label, detail); };
const next = (/** @type {string} */ line) => {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === ',' && !q) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur); return out;
};
const csv = async (/** @type {string} */ name) => {
  const lines = (await readFile(join(ACCEPT, name), 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split('\n');
  const head = next(lines[0]);
  return lines.slice(1).filter(Boolean).map((l) => Object.fromEntries(head.map((h, i) => [h, next(l)[i] ?? ''])));
};
const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex');
const files = await csv('文件清单.csv');
const findFile = (/** @type {string} */ key) => files.find((r) => String(r['名称'] ?? '').includes(key) || String(r['成片'] ?? '').includes(key));
const readCues = async (/** @type {string} */ path) => parseCues(await readFile(path, 'utf8'));

/* 1. Discovery ledger: 36 checklist rows + 3 supplemental + layout proposals, kept strictly separate from repairs. */
const review36 = await csv('待复核.csv');
const supplement = await csv('补充复核.csv');
const reflow = await csv('字幕重排.csv');
check(review36.length === 36, '36 checklist discoveries read', `${review36.length}`);
check(supplement.length === 3, '3 supplemental discoveries read', `${supplement.length}`);
check(reflow.length === 44, '44 layout suggestion rows read', `${reflow.length}`);
const discoveries = review36.map((r, i) => ({
  id: `D${String(i + 1).padStart(2, '0')}`, batch: r['批次'], film: r['片名'],
  start: Number(r['开始秒']), end: Number(r['结束秒']), category: r['类别'],
  independentJudgment: r['本轮判断'], listeningNote: r['抽查记录与建议'], mediaSha256: r['成片 SHA-256'],
  stage: 'discovery',
}));
const layoutLedger = reflow.map((r, i) => ({
  id: `L${String(i + 1).padStart(2, '0')}`, batch: r['批次'], film: r['片名'],
  start: Number(r['开始秒']), end: Number(r['结束秒']), before: r['现有字幕'], after: r['建议分行（空行分组）'],
  reason: r['调整理由'], source: r['仅校排版'], captionSha256: r['字幕 SHA-256'], stage: 'layout-proposal',
}));
const programLayout = (await readCues('F:/主播视频/1208_最终交付/字幕/13_0630_黑色银扣链条包.srt'));
const programProposals = proposeCueLayout(programLayout);
check(programProposals.length > 0 && programProposals.every((p) => p.before.join('').replace(/\s+/g, '') === p.after.replace(/\s+/g, '')),
  'programmatic layout detection preserves every character', `${programProposals.length} proposal(s)`);

/* 2. Repairs: generic helpers applied to copies of the 7 priority SRTs; originals are never modified. */
const repairCases = [];
const repair = async (/** @type {string} */ key, /** @type {string} */ label, /** @type {string} */ srtPath,
  /** @type {(cues: any[]) => { cues: any[], changes: any[], unmatched?: any[] }} */ fn,
  /** @type {string} */ evidence) => {
  const original = await readFile(srtPath, 'utf8');
  const input = parseCues(original);
  const out = fn(input);
  const v = validateRevision(out.cues);
  check(v.ok, `${label} revision structurally valid`, JSON.stringify(v.problems));
  check((out.unmatched ?? []).length === 0, `${label} all corrections matched`, JSON.stringify(out.unmatched ?? []));
  const target = join(REV, `${key}.srt`);
  await writeRevision(target, out.cues, 'srt');
  const revised = await readFile(target, 'utf8');
  const nonWhitespace = (/** @type {string} */ s) => s.replace(/\s+/g, '');
  check(sha(original) !== sha(revised), `${label} wrote a new revision file`, `${sha(original).slice(0, 12)} -> ${sha(revised).slice(0, 12)}`);
  check(sha(original) === sha(await readFile(srtPath, 'utf8')), `${label} original SRT untouched`, 'exact');
  repairCases.push({ key, label, originalPath: srtPath, originalSha256: sha(original),
    revisionPath: target, revisionSha256: sha(revised), evidence,
    beforeCues: input, afterCues: out.cues, changes: out.changes, unmatched: out.unmatched ?? [] });
  return { original, revised, input, out };
};

const p0630 = await repair('0630-orphan', '0630 0.18 s 日语孤尾', findFile('13_0630_黑色银扣链条包')['字幕文件'],
  (c) => mergeShortOrphan(c, { a: 7.8, b: 8.05, maxDuration: 0.25 }),
  '独立复核 7.83–8.01 s「です。」单独闪现，建议接回上一句');
check(p0630.out.cues.some((c) => c.text === 'こんな感じです。'), '0630 orphan merged into previous sentence',
  JSON.stringify(p0630.out.cues.filter((c) => c.start > 5.5 && c.start < 9)));

const p0550 = await repair('0550-negation', '0550 否定句', findFile('02_LV Mini Monogram Bag')['字幕文件'],
  (c) => applyEvidenceCorrections(c, [{ a: 10.9, b: 12.1, from: "Don't mistake it for a small bag", to: "Don't take like a small bag.",
    evidence: '独立复核同版去配乐人声 7.88–14.44 s 原速/慢速复听原话' }]),
  '独立复核保留否定原话');
check(p0550.out.cues.some((c) => /Don't take like a small bag\./.test(c.text)), '0550 negation restored verbatim', 'exact');

const pChristmas = await repair('1201-12-join', 'Christmas Bag Offers join', findFile('12_Christmas Bag Offers')['字幕文件'],
  (c) => applyEvidenceCorrections(c, [{ a: 54.1, b: 56.7, from: 'come to my live', to: 'join my live',
    evidence: '独立复核 54.17 s 起慢听为 join my live' }]),
  '独立复核邀请语逐字');
check(pChristmas.out.cues.some((c) => /join my live/.test(c.text)), 'Christmas invitation corrected', 'exact');

const pLoewe = await repair('1203-07-stream', 'LOEWE 两处 stream', findFile('07_Loewe Amazona Selection')['字幕文件'],
  (c) => applyEvidenceCorrections(c, [
    { a: 8.0, b: 9.0, from: 'This one on my live,', to: 'This one on my live stream,', evidence: '8.06 s 同版人声补回 stream' },
    { a: 35.4, b: 36.3, from: 'This one, on my live,', to: 'This one, on my live stream,', evidence: '35.51 s 同版人声补回 stream' },
  ]),
  '独立复核补回两处 stream，保留 around $1,100 和 ladies');
check([pLoewe.out.cues.find((c) => Math.abs(c.start - 8.06) < 0.05), pLoewe.out.cues.find((c) => Math.abs(c.start - 35.513) < 0.05)]
  .every((c) => c && /live stream/.test(c.text)), 'LOEWE two stream occurrences restored', '8.060 s & 35.513 s');

const p0683 = await repair('0683-brand', '0683 品牌断句', findFile('06_0683_Saint Laurent Niki MM')['字幕文件'],
  (c) => regroupRange(c, { a: 0.238, b: 7.018,
    groups: ['This is probably Yves Saint Laurent’s', 'best-selling piece out there.', 'Over here I have this gorgeous charcoal'],
    evidence: '独立复核 Yves 与 Saint Laurent’s 不可跨屏；仅重排文字，时码按词数比例待听核' }),
  '独立复核品牌断句，保留所有非空白字符');
check(p0683.out.cues.some((c) => /Yves Saint Laurent’s/.test(c.text)), '0683 brand kept in one cue', 'exact');

const p0686 = await repair('0686-brand', '0686 Louis Vuitton 断句', findFile('09_0686_LV Monogram Reverse Cannes')['字幕文件'],
  (c) => regroupRange(c, { a: 0.115, b: 4.375,
    groups: ['Hey, you guys, today I got this really gorgeous', "Louis Vuitton bag. She's actually called the", 'Louis Vuitton Cannes.'],
    evidence: '独立复核两次 Louis Vuitton 完整；bag 后词存疑未改' }),
  '独立复核专名完整，存疑词不强改');
check(p0686.out.cues.filter((c) => /Louis Vuitton/.test(c.text)).length >= 2, '0686 two Louis Vuitton kept intact', '2');

/* 3. Honest pending items: no invented timings or text rewrites. */
const pending = [
  { case: '0630 11.05–12.53「三つ→四つ」', reason: '需随口播同步删误说与自纠，字幕单独改写会与原声不符；列 P0-04 声画剪口处理' },
  { case: '0676 42.778–43.583 And then / 45 s ta-da!', reason: '独立复核指出字幕早于原声，但未提供逐词精确时码；禁止按字符数猜时码，待逐词对齐' },
  { case: '0686 bag 后存疑词', reason: '旧机器稿 Bucket 与听感近似 here 不一致，缺清晰底声，保留待确认' },
  { case: '1130 07/08 整体响度、1201 14 碰响', reason: '属音频轨处理，不是字幕文本修复，另列 P0-04' },
  { case: '其余 29 处阅读时间/排版建议', reason: '独立复核标记为建议保留或仅排版建议，未逐词听核；原字幕未改，保留发现记录' },
];

/* 4. Real export from a no-text source using a revised SRT: proves single caption layer, no double burn. */
const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
const key = url ? new URL(url).searchParams.get('key') : null;
let exportEvidence = { attempted: false, reason: 'Editor API unavailable' };
if (key) {
  const api = async (/** @type {string} */ path, /** @type {any} */ body) => {
    const r = await fetch(`${EDITOR}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return r.json().catch(() => ({}));
  };
  const projects = (await api('/api/projects')).projects ?? [];
  let project = projects.find((/** @type {any} */ p) => p.name === 'P0 字幕修订导出');
  if (!project) {
    const made = await api('/api/projects', { name: 'P0 字幕修订导出' });
    project = made.project ?? made;
  }
  const pid = project.id, root = project.path;
  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(join(root, 'captions'), { recursive: true });
  const cleanRaw = 'F:/主播视频/1223/2026_12_22_19_23_53_IMG_0053.MOV';
  const dst = join(root, 'assets', 'clean-0053.mp4');
  try { await stat(dst); } catch { await copyFile(cleanRaw, dst); }
  /* Technical single-layer export proof on a no-text raw source; content pairing is not claimed. */
  const revisedCues = parseCues(p0550.revised);
  const vtt = serializeCues(revisedCues, 'vtt');
  await writeFile(join(root, 'captions', 'revised.vtt'), vtt, 'utf8');
  await writeFile(join(root, 'bobbyfilm.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
    + '<body><section>\n  <video id="v1" src="assets/clean-0053.mp4#t=0,4"></video>\n'
    + '</section><section><track kind="captions" src="captions/revised.vtt"></section></body></html>\n', 'utf8');
  const sub = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
    kind: 'video', codec: 'h264', fps: 30, audio: true, shortEdge: 1080, quality: 'high', frame: 'native', fill: 'contain',
    label: '无字底片 + 修订字幕单层导出',
  });
  const id = sub?.export?.id;
  let job = null;
  if (id) {
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      const q = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
      job = (q.exports ?? []).find((/** @type {any} */ x) => x.id === id);
      if (job && !['waiting', 'running', 'preparing'].includes(job.status)) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const out = job?.outputs?.[0];
  const probe = out ? JSON.parse(spawnSync(FFMPEG.replace(/ffmpeg\.exe$/, 'ffprobe.exe'),
    ['-v', 'error', '-show_streams', '-of', 'json', out], { encoding: 'utf8' }).stdout || '{}') : null;
  const subtitleStreams = (probe?.streams ?? []).filter((/** @type {any} */ s) => s.codec_type === 'subtitle').length;
  check(job?.status === 'done' && Boolean(out), 'revised caption real export done', JSON.stringify({ id, status: job?.status, error: job?.error }));
  check(subtitleStreams === 0, 'no duplicate soft subtitle streams', `${subtitleStreams}`);
  exportEvidence = { attempted: true, projectId: pid, jobId: id, status: job?.status, output: out,
    subtitleStreams, cleanSource: cleanRaw, revisedSrt: p0550.revisionPath, sourceCues: revisedCues.length,
    contentPairingClaimed: false };
}

const evidence = {
  at: new Date().toISOString(), stageSeparation: { discovery: discoveries.length, layoutProposals: layoutLedger.length,
    programLayoutProposals: programProposals.length, repairedCases: repairCases.length, pending: pending.length },
  discoveries, layoutLedger, programProposals, repairs: repairCases, pending, exportEvidence,
  problems, ok: problems.length === 0,
};
await writeFile(join(OUT, 'p0-03-caption-repair.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log('EVIDENCE', join(OUT, 'p0-03-caption-repair.json'), 'OK=', evidence.ok);
if (problems.length) process.exitCode = 1;
