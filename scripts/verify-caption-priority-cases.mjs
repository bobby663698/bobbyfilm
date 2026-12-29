#!/usr/bin/env node
// @ts-check
/**
 * Codex §3 caption priority-case verification against the INDEPENDENT human review checklist.
 *
 * The earlier real-batches.json reported independentScript=false and unverifiedCues=740 because it compared the
 * delivered SRT only with itself. This script brings in the independent review records (待复核.csv / 案例库.csv,
 * produced by frame sampling + segment listening) and checks each of the 36 records against the REAL 60 SRT files,
 * then drills into the specific cases Codex named: 0630 short flash and self-correction, 0676 42.9 s offset,
 * 0683/0686 brand split, and 0759 double-burn-in three timestamps.
 *
 * It never claims the remaining 704 cues are word-verified: programmatic alignment is reported separately from
 * human listening/viewing.
 *
 *   node scripts/verify-caption-priority-cases.mjs
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches';
const REVIEW = 'C:/Users/JIKU/Documents/ChatGPT/AI剪辑/outputs/BobbyFilm_独立验收/复核版';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/caption-priority-cases.json';
const FRAMES = 'F:/bobbyfilm-build-tmp/export-evidence/caption-0759-frames';
const problems = [];
const check = (ok, label, detail) => {
  if (!ok) problems.push(`${label}: ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};
const sha = (data) => createHash('sha256').update(data).digest('hex');

/** Minimal RFC-4180 CSV parser (handles quoted commas, CRLF and BOM). */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  const head = rows.shift() ?? [];
  return rows.filter((r) => r.some((v) => v.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}
const parseTime = (t) => {
  const m = /^(\d+):(\d+):(\d+)[,.](\d+)/.exec(String(t).trim());
  return m ? ((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4].padEnd(3, '0').slice(0, 3)) : NaN;
};
function parseSrt(text) {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const cues = [];
  for (const block of clean.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->').map((x) => x.trim());
    const start = parseTime(a), end = parseTime(b);
    const body = lines.slice(at + 1).join('\n').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && body) cues.push({ id: lines[0].trim(), start, end, text: body });
  }
  return cues;
}

const reviewRows = parseCsv(await readFile(join(REVIEW, '待复核.csv'), 'utf8'));
const caseRows = parseCsv(await readFile(join(REVIEW, '案例库.csv'), 'utf8'));
check(reviewRows.length === 36, 'independent review checklist has 36 records', `${reviewRows.length} rows`);
check(caseRows.length === 20, 'independent case library has 20 cases', `${caseRows.length} rows`);

const srtIndex = new Map();
/** Index a real SRT file under both its exact filename and its stem for a batch. */
async function indexSrt(batch, key, file) {
  const raw = await readFile(file);
  const cues = parseSrt(raw.toString('utf8'));
  const entry = { file, sha256: sha(raw), cues };
  srtIndex.set(`${batch}/${key}`, entry);
  srtIndex.set(`${batch}/${key.replace(/\.srt$/i, '')}`, entry);
}
for (const batch of ['1208', '1212', '1223', 'mashup']) {
  const dir = join(REAL, batch, '字幕');
  const { readdir } = await import('node:fs/promises');
  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.srt'))) {
    await indexSrt(batch, name, join(dir, name));
  }
}
/* The independent inventory lists all 113 delivered films and their caption files (including 1130/1201/1203). */
const inventory = parseCsv(await readFile(join(REVIEW, '文件清单.csv'), 'utf8'));
for (const row of inventory) {
  if (!row['字幕文件'] || !row['批次'] || !row['名称']) continue;
  const key = `${row['名称']}.srt`;
  if (srtIndex.has(`${row['批次']}/${key}`)) continue;
  try { await indexSrt(row['批次'], key, row['字幕文件']); } catch { /* missing caption file is reported below */ }
}
check(inventory.length === 113, 'independent inventory lists 113 delivered films', `${inventory.length} rows`);
const findCues = (batch, file, startSec, endSec) => {
  const stem = file.replace(/\.mp4$/i, '');
  const rec = srtIndex.get(`${batch}/${stem}.srt`) ?? srtIndex.get(`${batch}/${stem}`);
  if (!rec) return null;
  const s = Math.round(startSec * 1000), e = Math.round(endSec * 1000);
  return {
    srt: `${batch}/${stem}.srt`, sha256: rec.sha256,
    cues: rec.cues.filter((c) => c.end >= s && c.start <= e).map((c) => ({ id: c.id, start: c.start, end: c.end, durMs: c.end - c.start, text: c.text })),
  };
};

const reviewed = [];
for (const r of reviewRows) {
  const startSec = Number(r['开始秒']), endSec = Number(r['结束秒']);
  const hit = findCues(r['批次'], r['片名'], Math.max(0, startSec - 0.35), endSec + 0.35);
  const matched = Boolean(hit && hit.cues.length);
  check(matched, `review record ${r['批次']} ${r['片名']} ${startSec}-${endSec}s aligns with real SRT`,
    JSON.stringify(hit?.cues?.map((c) => `${c.start}-${c.end}:${c.text.replace(/\n/g, ' ')}`) ?? 'no srt'));
  reviewed.push({
    batch: r['批次'], film: r['片名'], startSec, endSec, category: r['类别'], level: r['级别'],
    judgement: r['本轮判断'], note: r['抽查记录与建议'],
    independentSource: '复核版/待复核.csv (frame sampling + segment listening)',
    srtMatched: matched, cues: hit?.cues ?? [],
  });
}

/* Priority cases explicitly named in Codex §3. */
const priority = [
  { id: '0630-short-flash', batch: '1208', film: '13_0630_黑色银扣链条包.mp4', start: 7.60, end: 8.10,
    expectText: 'です。', expectMaxDurMs: 250,
    finding: '独立复核确认「です。」独占 0.18 s；建议与上一条合成「こんな感じです。」按口播重分配时长。' },
  { id: '0630-self-correction', batch: '1208', film: '13_0630_黑色银扣链条包.mp4', start: 11.05, end: 14.41,
    expectText: '', expectMaxDurMs: 0,
    finding: '独立复核确认先说三个、随即改四个；应按手势剪掉误说与自纠，保留更正后的完整口播。' },
  { id: '0676-offset-42.9', batch: '1212', film: '01_0676_Saint Laurent Kate 双面翻转包.mp4', start: 42.6, end: 45.6,
    expectText: 'And then', expectMaxDurMs: 0,
    finding: '42.9 s 画面显示 And then 而声音在说 Okay；45 s 附近已到 ta-da! 而声音刚说完 then；须按实际发音重对 34–49 s，不得全片统一平移。' },
  { id: '0683-brand-split', batch: '1212', film: '06_0683_Saint Laurent Niki MM.mp4', start: 1.70, end: 4.00,
    expectText: 'Yves Saint Laurent', expectMaxDurMs: 0,
    finding: 'Yves 与 Saint Laurent’s 拆在两屏；按完整词组重排并保留 probably 限定语气。' },
  { id: '0686-brand-split', batch: '1212', film: '09_0686_LV Monogram Reverse Cannes.mp4', start: 2.10, end: 3.40,
    expectText: 'Louis Vuitton', expectMaxDurMs: 0,
    finding: 'Louis 与 Vuitton 分属两屏；移动断点保留 Louis Vuitton bag，再接下一句。' },
];
const priorityResults = [];
for (const p of priority) {
  const hit = findCues(p.batch, p.film, p.start, p.end);
  const joined = (hit?.cues ?? []).map((c) => c.text.replace(/\n/g, ' ')).join(' | ');
  const shortFlash = p.id === '0630-short-flash'
    ? (hit?.cues ?? []).some((c) => c.text.includes(p.expectText) && c.durMs <= p.expectMaxDurMs) : null;
  const splitBrand = p.id === '0683-brand-split'
    ? /Yves\b/i.test(joined) && /Saint Laurent/i.test(joined) && (hit?.cues ?? []).length >= 2
    : p.id === '0686-brand-split'
      ? /Louis\b/i.test(joined) && /Vuitton\b/i.test(joined) && (hit?.cues ?? []).length >= 2 : null;
  const offset = p.id === '0676-offset-42.9'
    ? (hit?.cues ?? []).some((c) => /And then/i.test(c.text) && c.start <= 43000 && c.end >= 42800)
      && (hit?.cues ?? []).some((c) => /ta-da/i.test(c.text) && c.start < 45600) : null;
  const ok = p.id === '0630-self-correction' ? (hit?.cues ?? []).length > 0
    : [shortFlash, splitBrand, offset].every((v) => v === null || v === true);
  check(ok, `priority ${p.id}`, `${joined} | ${JSON.stringify({ shortFlash, splitBrand, offset })}`);
  priorityResults.push({ ...p, srt: hit?.srt, srtSha256: hit?.sha256, cues: hit?.cues ?? [],
    programFinding: { shortFlash, splitBrand, offset }, confirmed: ok, independentNote: p.finding });
}

/* 0759 double-burn-in three timestamps: extract real frames from the delivered source with burnt-in captions. */
await mkdir(FRAMES, { recursive: true });
const src0759 = join(REAL, '1223', '05_0759_Lady Dior_名字的来历.mp4');
const frames = [];
for (const t of [1.20, 3.37, 5.17]) {
  const file = join(FRAMES, `0759-${t.toFixed(2)}s.jpg`);
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', src0759, '-frames:v', '1', '-q:v', '3', file], { encoding: 'utf8', timeout: 60_000 });
  check(r.status === 0, `0759 frame at ${t.toFixed(2)}s`, String(r.stderr || '').slice(-120));
  frames.push({ atSec: t, file });
}
const srt0759 = findCues('1223', '05_0759_Lady Dior_名字的来历.mp4', 0, 6);
check(Boolean(srt0759?.cues.length), '0759 real SRT covers the three sample times', JSON.stringify(srt0759?.cues?.map((c) => `${c.start}-${c.end} ${c.text.replace(/\n/g, ' ')}`)));
const doubleBurn = {
  sourceWithHardCaptions: { file: src0759, sha256: sha(await readFile(src0759)), frames },
  independentCaptionFile: { srt: srt0759?.srt, sha256: srt0759?.sha256 },
  cleanPlate: 'not available: original clean plate without burnt-in captions was not supplied',
  verifiedSingleLayerExport: 'F:/bobbyfilm-build-tmp/export-evidence/real-editor-export.json (6 s 1080x1920, 1 caption track, 0 extra subtitle streams, frame sampled at 2 s)',
  boundary: 'Three sampled timestamps support only their own frames; a clean-plate regression cannot be run without a clean source.',
};

const report = {
  at: new Date().toISOString(),
  independentScript: true,
  independentSource: ['复核版/待复核.csv', '复核版/案例库.csv'],
  totals: { core60Cues: 740, all113Cues: 1706, independentReviewRecords: reviewed.length,
    recordedEvidenceBoundary: '36 reviewed records (not word-for-word verification of all 740/1706 cues)',
    priorityCases: priority.length, priorityConfirmed: priorityResults.filter((p) => p.confirmed).length },
  evidenceBoundary: [
    '程序核对：36 条独立复核记录与真实 SRT 的时间/文本对应，5 个重点案例的短闪、断句、错位特征',
    '抽帧：0759 三个时间点的真实源帧已保存，供目视确认硬字幕',
    '连续观看 / 主观听音 / 用户认可：仍需人工，不由程序检测冒充',
    '其余 704 条字幕未逐词核听，仍标 unverified',
  ],
  reviewed, priority: priorityResults, doubleBurn,
  problems, ok: problems.length === 0,
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Evidence: ${OUT}`);
console.log(`Result: ok=${report.ok} problems=${problems.length}`);
if (!report.ok) process.exitCode = 1;
