// @ts-check
/** P0-01 evidence: parity with the independent advisor rules, 44 historical cuts, and review-only guarantees. */
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { deriveReviewSuggestions, parseWordTranscript, parseSrtWords, proposeCueLayout, parseCaptionCues, buildReviewReport, sha256File } from '../packages/bobbyfilm/editor/server/host-review-advisor.mjs';

const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-02';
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

/* 2. All 44 historical cut points: re-test every one, classify into the five required buckets. */
const csvSplit = (line) => {
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
};
const cutsCsv = await readFile(`${ACCEPT}/主播剪辑判断_01/删段对照.csv`, 'utf8');
const lines = cutsCsv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
const cutRows = lines.slice(1).map((l) => {
  const cols = csvSplit(l);
  return { id: cols[0], start: Number(cols[1]), end: Number(cols[2]), listenRange: cols[3], label: cols[4], rationale: cols[5], overlapHint: cols[6], media: cols[7], sha: cols[8], note: cols.slice(9).join(',') };
}).filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end));
check(cutRows.length === 44, '44 historical cut points read', `${cutRows.length}`);
check(cutRows.filter((r) => r.overlapHint === '未提示').length === 28, '28 previously-unflagged cut points identified', `${cutRows.filter((r) => r.overlapHint === '未提示').length}`);

const buckets = { 真问题: [], 编辑选择: [], 误报: [], 漏报: [], 证据不足: [] };
const allSuggestions = [];
for (const row of cutRows) {
  const m = bySha.get(row.sha);
  const p = report.hostJudgments.proposals.find((x) => x.sha256 === row.sha);
  let items = [], precision = 'none';
  if (m && p && p.precision !== 'none' && p.transcriptPath) {
    const text = await readFile(p.transcriptPath, 'utf8');
    const parsed = p.transcriptPath.toLowerCase().endsWith('.srt')
      ? parseSrtWords(text, m.meta.duration)
      : parseWordTranscript(JSON.parse(text), m.meta.duration);
    precision = parsed.precision;
    items = deriveReviewSuggestions(m, parsed.words, precision === 'word' ? 'word' : 'cue');
  }
  allSuggestions.push(...items.map((x) => ({ ...x, sha: row.sha })));
  const hit = items.filter((x) => x.state === 'review' && Math.min(row.end, x.end) - Math.max(row.start, x.start) >= 0.25);
  const label = row.label ?? '';
  const uncertain = /待核|待查|存疑/.test(label);
  const speechError = /口误|改口|重复|重起|重说|卡词|否定|孤尾|补全|代词|主语|措辞/.test(label);
  const editorial = /间隙|等待|摆位|动作|整理|展示|停顿/.test(label);
  let bucket, why;
  if (!m || precision === 'none') { bucket = '证据不足'; why = '没有词级转写或声学测量，不能判断该剪口'; }
  else if (hit.length && speechError) { bucket = '真问题'; why = `建议命中 ${hit.map((h) => h.kind).join('/')}，且复听分类为口播问题`; }
  else if (hit.length) { bucket = '编辑选择'; why = `建议命中 ${hit.map((h) => h.kind).join('/')}，但复听分类偏展示/节奏取舍，需人工确认`; }
  else if (uncertain) { bucket = '证据不足'; why = '复听分类含事实/措辞待核，自动规则不据单一信号下结论'; }
  else if (editorial && !speechError) { bucket = '编辑选择'; why = '属于空当、摆位或动作节奏取舍，未提示不等于漏检'; }
  else { bucket = '漏报'; why = '复听分类为明确口播问题，但当前建议未在 ±0.25 秒重合'; }
  buckets[bucket].push({ ...row, precision, hits: hit.map((h) => `${h.kind}(${h.state})`), why });
}
/* False-positive candidates: review suggestions with no overlap against any of the 44 historical cuts. */
const falsePositiveCandidates = allSuggestions.filter((s) =>
  s.state === 'review' && !cutRows.some((r) => r.sha === s.sha && Math.min(r.end, s.end) - Math.max(r.start, s.start) >= 0.25));
buckets.误报 = falsePositiveCandidates.map((s) => ({ sha: s.sha, start: s.start, end: s.end, kind: s.kind, label: s.label,
  caveat: '与 44 个历史剪口无 ≥0.25 秒重合；未逐条人工复听，不能直接断定全部是误报' }));
check(cutRows.length === Object.values(buckets).filter((k) => k !== buckets.误报).reduce((a, b) => a + b.length, 0),
  'every historical cut assigned exactly one of the four cut buckets', JSON.stringify(Object.fromEntries(Object.entries(buckets).filter(([k]) => k !== '误报').map(([k, v]) => [k, v.length]))));
check(cutRows.filter((r) => r.overlapHint === '未提示').every((r) =>
  Object.values(buckets).filter((k) => k !== buckets.误报).some((arr) => arr.some((x) => x.id === r.id && x.start === r.start && x.end === r.end))),
  'all 28 previously-unflagged cuts explicitly re-evaluated');

/* 3. Caption layout proposals preserve every non-whitespace character and punctuation. */
const sampleCues = [
  { start: 7.83, end: 8.01, text: 'です。' }, { start: 8.05, end: 9.1, text: 'こんな感じです。' },
  { start: 10, end: 10.5, text: 'Yves' }, { start: 10.5, end: 11.2, text: "Saint Laurent's" },
];
const layout = proposeCueLayout(sampleCues);
check(layout.length > 0 && layout.every((q) => !q.allowAutoCut), 'cue layout proposals are evidence only', `${layout.length}`);
check(layout.every((q) => q.before.join('').replace(/\s+/g, '') === q.after.replace(/\s+/g, '')),
  'cue layout preserves all non-whitespace characters', 'exact');

/* 4. Independent real material never used in the Codex debug measurements. */
const independentFiles = [
  'F:/主播视频/1208_最终交付/02_0613_洛意威拼片包双色对比.mp4',
  'F:/主播视频/1208_最终交付/16_0634_木桌陈列介绍.mp4',
  'F:/主播视频/1130_剪辑交付/01_LV_棕棋盘包开箱.mp4',
];
const independent = [];
for (const file of independentFiles) {
  const sha = await sha256File(file);
  check(!bySha.has(sha), `independent file not in debug measurements: ${basename(file)}`, sha.slice(0, 12));
  const built = await buildReviewReport(file, { project: `independent-${basename(file, '.mp4')}`, motion: true, audio: true });
  const autoCut = (built.items ?? []).filter((x) => x.allowAutoCut === true).length;
  const bound = built.sha256 === sha && built.media === file && built.timeline === 'seconds_on_input'
    && built.coverage?.text === false && built.allowAutoCut === false;
  check(bound && autoCut === 0,
    `independent report review-only with conservative missing-transcript coverage: ${basename(file)}`,
    JSON.stringify({ items: built.items?.length, bound, autoCut, coverage: built.coverage }));
  independent.push({ file, sha256: sha, versionHash: built.sha256, project: built.project,
    timeline: built.timeline, allowAutoCut: built.allowAutoCut, coverage: built.coverage,
    items: (built.items ?? []).map((x) => ({ kind: x.kind, start: x.start, end: x.end, state: x.state, signal: x.signal })) });
}

const evidence = {
  at: new Date().toISOString(), comparedProposals: compared, parityMismatches: mismatches,
  historicalCuts: {
    total: cutRows.length, previouslyUnflagged: cutRows.filter((r) => r.overlapHint === '未提示').length,
    bucketCounts: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length])),
    classificationRule: '先看测量/词级证据是否齐备；再看 ≥0.25 秒建议重合与复听分类；命中口播问题=真问题，命中展示/节奏=编辑选择；无命中且待核=证据不足，无命中且空当/动作=编辑选择，其余=漏报；误报单列所有与 44 剪口无重合的 review 建议候选',
    accuracyClaim: '未测独立准确率；样本参与开发，时间重合不等于原因正确，误报候选未经人工逐条复听',
    buckets,
  },
  independentMaterial: independent,
  cueLayout: layout, problems, ok: problems.length === 0,
};
await writeFile(`${OUT}/host-review-advisor.json`, JSON.stringify(evidence, null, 2) + '\n');
console.log('EVIDENCE', `${OUT}/host-review-advisor.json`, 'OK=', evidence.ok);
if (problems.length) process.exitCode = 1;
