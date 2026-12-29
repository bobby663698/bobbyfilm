// @ts-check
/** P0-01 evidence: parity with the independent advisor rules, 44 historical cuts, and review-only guarantees. */
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { deriveReviewSuggestions, parseWordTranscript, parseSrtWords, proposeCueLayout, parseCaptionCues } from '../packages/bobbyfilm/editor/server/host-review-advisor.mjs';

const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-01';
const PY = 'E:/AI剪辑/.venv/Scripts/python.exe';
const HOST = 'C:/Users/JIKU/Documents/ChatGPT/AI剪辑/work/bobby_independent/host_v1';
const ACCEPT = 'C:/Users/JIKU/Documents/ChatGPT/AI剪辑/outputs/BobbyFilm_独立验收';
const INTAKE = 'C:/Users/JIKU/Documents/ChatGPT/AI剪辑/work/batch1223_analysis/intake';
await mkdir(OUT, { recursive: true });

const problems = [];
const check = (/** @type {boolean} */ ok, /** @type {string} */ name, /** @type {string} */ detail = '') => {
  if (!ok) problems.push(`${name}: ${detail}`);
  console.log(ok ? 'PASS' : 'FAIL', name, detail);
};

const report = JSON.parse(await readFile(`${ACCEPT}/主播剪辑判断_01/report.json`, 'utf8'));
const measurements = JSON.parse(await readFile(`${HOST}/measurements.json`, 'utf8'));
const byPath = new Map(measurements.map((m) => [m.path.toLowerCase(), m]));
const bySha = new Map(measurements.map((m) => [m.sha256, m]));

/* 1. Rule fidelity on every real word-level transcript and SRT in the independent report. */
const pyScript = `
import json,sys
sys.path.insert(0,${JSON.stringify(HOST)})
from advisor import transcribe,decide,validate
from measure import load
data=json.load(open(${JSON.stringify(`${ACCEPT}/主播剪辑判断_01/report.json`)},encoding='utf8'))
meas={m['sha256']:m for m in json.load(open(${JSON.stringify(`${HOST}/measurements.json`)},encoding='utf8'))}
out=[]
for p in data['hostJudgments']['proposals']:
    m=meas.get(p['sha256'])
    if not m: continue
    if p['precision']=='none':
        words=[]
    else:
        words,clock=transcribe(p['transcriptPath'],m)
    items=decide(m,words,p['precision'])
    out.append({'sha256':p['sha256'],'precision':p['precision'],'items':items})
print(json.dumps(out,ensure_ascii=False))
`;
const pyRun = spawnSync(PY, ['-B', '-X', 'utf8', '-c', pyScript], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
check(pyRun.status === 0, 'independent advisor.py executed', String(pyRun.stderr || '').slice(0, 300));
const pyItems = pyRun.status === 0 ? JSON.parse(pyRun.stdout) : [];
const byShaPy = new Map(pyItems.map((x) => [x.sha256, x]));

let compared = 0, mismatches = [];
for (const p of report.hostJudgments.proposals) {
  const m = bySha.get(p.sha256);
  if (!m) continue;
  let words = [], precision = 'none';
  if (p.precision !== 'none' && p.transcriptPath) {
    const text = await readFile(p.transcriptPath, 'utf8');
    const parsed = p.transcriptPath.toLowerCase().endsWith('.srt')
      ? parseSrtWords(text, m.meta.duration)
      : parseWordTranscript(JSON.parse(text), m.meta.duration);
    words = parsed.words;
    precision = parsed.precision;
  }
  const mine = deriveReviewSuggestions(m, words, precision === 'word' ? 'word' : 'cue');
  const theirs = byShaPy.get(p.sha256)?.items ?? [];
  compared++;
  const key = (/** @type {any[]} */ arr) => arr.map((x) => `${x.kind}|${x.start}|${x.end}|${x.state}`).join(';');
  if (key(mine) !== key(theirs)) {
    mismatches.push({ media: basename(p.media), precision, mine: mine.length, theirs: theirs.length,
      firstDiff: mine.findIndex((x, i) => !theirs[i] || key([x]) !== key([theirs[i]])) });
  }
}
check(compared === pyItems.length && compared >= 20, 'real proposals parity sample size', `${compared}/${pyItems.length}`);
check(mismatches.length === 0, 'JS advisor rules match independent advisor.py on all real samples', JSON.stringify(mismatches.slice(0, 5)));
check(report.hostJudgments.proposals.every((p) => !p.allowAutoCut && p.items.every((/** @type {any} */ i) => !i.allowAutoCut)),
  'independent proposals never allow automatic cut', `${report.hostJudgments.proposals.length} proposals`);

/* 2. 44 historical cut points: overlap vs. suggestions, with explicit non-accuracy classification. */
const cutsCsv = await readFile(`${ACCEPT}/主播剪辑判断_01/删段对照.csv`, 'utf8');
const lines = cutsCsv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
const cutRows = lines.slice(1).map((l) => {
  const cols = l.split(',');
  return { id: cols[0], start: Number(cols[1]), end: Number(cols[2]), label: cols[4], overlapHint: cols[6], media: cols[7], sha: cols[8], note: cols.slice(9).join(',') };
}).filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end));
check(cutRows.length === 44, '44 historical cut points read', `${cutRows.length}`);
const overlapping = [], unflagged = [];
for (const row of cutRows) {
  const m = bySha.get(row.sha);
  const p = report.hostJudgments.proposals.find((x) => x.sha256 === row.sha);
  let items = [];
  if (m && p && p.precision !== 'none' && p.transcriptPath) {
    const text = await readFile(p.transcriptPath, 'utf8');
    const parsed = p.transcriptPath.toLowerCase().endsWith('.srt')
      ? parseSrtWords(text, m.meta.duration)
      : parseWordTranscript(JSON.parse(text), m.meta.duration);
    items = deriveReviewSuggestions(m, parsed.words, parsed.precision === 'word' ? 'word' : 'cue');
  }
  const hit = items.filter((x) => Math.min(row.end, x.end) - Math.max(row.start, x.start) >= 0.25);
  if (hit.length) overlapping.push({ ...row, hits: hit.map((h) => h.kind) });
  else unflagged.push({ ...row, classification: 'editorial-choice-or-insufficient-evidence', rationale: '时间重合不能证明原因正确或边界准确' });
}
check(overlapping.length > 0 && unflagged.length > 0, 'historical cuts separated into flagged and unflagged', `${overlapping.length} flagged / ${unflagged.length} unflagged`);

/* 3. Caption layout proposals preserve every non-whitespace character and punctuation. */
const sampleCues = [
  { start: 7.83, end: 8.01, text: 'です。' }, { start: 8.05, end: 9.1, text: 'こんな感じです。' },
  { start: 10, end: 10.5, text: 'Yves' }, { start: 10.5, end: 11.2, text: "Saint Laurent's" },
];
const layout = proposeCueLayout(sampleCues);
check(layout.length > 0 && layout.every((q) => !q.allowAutoCut), 'cue layout proposals are evidence only', `${layout.length}`);
check(layout.every((q) => q.before.join('').replace(/\s+/g, '') === q.after.replace(/\s+/g, '')),
  'cue layout preserves all non-whitespace characters', 'exact');

const evidence = {
  at: new Date().toISOString(), comparedProposals: compared, parityMismatches: mismatches,
  historicalCuts: { total: cutRows.length, flaggedOverlap25ms: overlapping.length, unflagged: unflagged.length,
    classification: ['真问题', '编辑选择', '误报', '漏报', '证据不足'],
    accuracyClaim: '未测独立准确率；样本参与开发，时间重合不等于原因正确',
    overlapping: overlapping.map((x) => ({ id: x.id, start: x.start, end: x.end, label: x.label, hits: x.hits })),
    unflagged: unflagged.map((x) => ({ id: x.id, start: x.start, end: x.end, label: x.label, classification: x.classification })),
  },
  cueLayout: layout, problems, ok: problems.length === 0,
};
await writeFile(`${OUT}/host-review-advisor.json`, JSON.stringify(evidence, null, 2) + '\n');
console.log('EVIDENCE', `${OUT}/host-review-advisor.json`, 'OK=', evidence.ok);
if (problems.length) process.exitCode = 1;
