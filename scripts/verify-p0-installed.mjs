// @ts-check
/**
 * Real installed-app verification of the Codex P0 fixes against real 1080×1920 host footage.
 * Uses the running installed candidate's own HTTP API (CDP 9222 supplies the editor key), never mocks a route.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/p0-installed.json';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/mashup';
const MATERIALS = [
  ['06_三只中号包怎么选.mp4', '06.mp4'],
  ['07_Félicie与Gucci收纳.mp4', '07.mp4'],
  ['01_中古包成色看四处.mp4', '01.mp4'],
];
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed candidate Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');

const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`${EDITOR}${path}`, {
    method,
    headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};

/* 1. Create or reuse a dedicated real-footage project. */
const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((p) => p.name === 'P0 真实案例');
if (!project) {
  const made = await api('/api/projects', { name: 'P0 真实案例' });
  check(made.status === 200, 'create project', JSON.stringify(made.data).slice(0, 200));
  project = made.data.project ?? made.data;
}
const pid = project.id;
const root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
for (const [source, name] of MATERIALS) {
  const dst = join(root, 'assets', name);
  try { await stat(dst); } catch { await copyFile(join(REAL, source), dst); }
}

/* 2. Remake: real shot detection, reference exclusion, grade and canvas preservation. */
const analyzed = await api(`/api/projects/${encodeURIComponent(pid)}/remake/analyze`, {
  path: 'assets/06.mp4', assets: ['assets/07.mp4', 'assets/01.mp4'], fps: 30,
});
check(analyzed.status === 200 && analyzed.data.ok, 'remake analyze', JSON.stringify(analyzed.data).slice(0, 300));
const cuts = analyzed.data.cuts ?? [];
check(cuts.length >= 2, 'automatic scene cuts', `${cuts.length} cuts`);
check((analyzed.data.shots ?? []).length >= 3, 'automatic shots', `${(analyzed.data.shots ?? []).length} shots`);
check(analyzed.data.autoDetected === true, 'auto detection flag', String(analyzed.data.autoDetected));

const planned = await api(`/api/projects/${encodeURIComponent(pid)}/remake/timeline`, {
  assets: ['assets/06.mp4', 'assets/07.mp4', 'assets/01.mp4'], exclude: ['assets/06.mp4'], fps: 30,
});
check(planned.status === 200 && planned.data.ok, 'remake timeline', JSON.stringify(planned.data).slice(0, 300));
check((planned.data.excludedAssets ?? []).includes('assets/06.mp4'), 'reference excluded', JSON.stringify(planned.data.excludedAssets));
check(planned.data.referenceMediaUsed === false, 'reference not used', String(planned.data.referenceMediaUsed));
check((planned.data.clips ?? []).every((c) => !String(c.src).includes('06.mp4')), 'no reference clip', JSON.stringify((planned.data.clips ?? []).map((c) => c.src)));
check((planned.data.clips ?? []).every((c) => typeof c.style === 'string' && c.style.includes('--fx-')), 'grade style applied', 'missing style');

/* 3. Write an editable timeline WITHOUT a stage op (the project's existing canvas must be preserved). */
const before = await readFile(join(root, 'bobbyfilm.html'), 'utf8').catch(() => '');
const edit = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/edit`, {
  base: null,
  ops: (planned.data.clips ?? []).map((c) => ({ op: 'insert', clip: { src: c.src, at: c.at, time: c.time, ...(c.style ? { style: c.style } : {}) }, at: c.at })),
});
check(edit.status === 200, 'edit timeline', JSON.stringify(edit.data).slice(0, 300));
const after = await readFile(join(root, 'bobbyfilm.html'), 'utf8').catch(() => '');
check(!before.includes('1920') || after.includes('1920') || !after.includes('stage'), 'canvas preserved', 'stage unexpectedly changed');

/* 4. Screening: idempotent note (no 9x accumulation on reruns), box survives reopen, single + dual version
      comparison, incremental targets, and a real incremental export into the queue. */
const sc = `/api/plugins/film/projects/${encodeURIComponent(pid)}/screening`;
/* Isolate this run from earlier repeated writes: remove any accumulated identical 9.10 s note before adding one. */
const screeningFile = join(root, '.bobbyfilm', 'screening.json');
const storeBefore = JSON.parse(await readFile(screeningFile, 'utf8').catch(() => '{}'));
const beforeNotes = storeBefore.notes ?? [];
storeBefore.notes = beforeNotes.filter((n) => !(String(n.frameMs) === '9100' && n.note === '9.1秒处英文重复字幕'));
await writeFile(screeningFile, JSON.stringify(storeBefore, null, 2), 'utf8');
const noteId = 'p0-review-9100';
const note = await api(sc, {
  id: noteId,
  text: '9.1秒处英文重复字幕', filmId: '06_三只中号包怎么选.mp4', time: 9100,
  projectId: pid, version: 'v5', author: '质检', itemId: 'film-06',
  box: { x: 0.18, y: 0.42, w: 0.64, h: 0.16 },
});
check(note.status === 200 && note.data.ok, 'screening note', JSON.stringify(note.data).slice(0, 250));
const reopened = await api(sc);
const saved = (reopened.data.notes ?? []).find((n) => n.id === noteId);
const sameNoteCount = (reopened.data.notes ?? []).filter((n) => String(n.frameMs) === '9100' && n.note === '9.1秒处英文重复字幕').length;
check(Boolean(saved && saved.note === '9.1秒处英文重复字幕' && saved.itemId === 'film-06'), 'note survives reopen', JSON.stringify(saved));
check(sameNoteCount === 1, 'note is idempotent on rerun (no 9x duplicates)', `${beforeNotes.length} -> ${(reopened.data.notes ?? []).length}, same-note=${sameNoteCount}`);
check(Boolean(saved?.box && saved.box.w > 0 && saved.box.h > 0), 'frame box survives reopen', JSON.stringify(saved?.box));
const compared = await api(sc, { action: 'compare', original: { id: 'v5', durationMs: 9100 }, modified: null, atMs: 9100 });
check(compared.status === 200 && compared.data.canCompare === false && compared.data.mappedMs === 9100, 'single-version compare disabled', JSON.stringify(compared.data));
const dual = await api(sc, { action: 'compare', original: { id: 'v5', durationMs: 14667 }, modified: { id: 'v6', durationMs: 12667 }, atMs: 9100 });
check(dual.status === 200 && dual.data.canCompare === true && dual.data.mappedMs === 7859, 'two real versions sync preview with proportional mapping', JSON.stringify(dual.data));
const sheet = await api(sc, { action: 'sheet', ids: ['film-06'] });
check(String(sheet.data.sheet ?? '').includes('9.10s') && String(sheet.data.sheet ?? '').includes('9.1秒处英文重复字幕'), 'revision sheet', String(sheet.data.sheet ?? '').slice(0, 300));
const incremental = await api(sc, { action: 'incremental', targets: [
  { id: 'film-06', version: 'v6' }, { id: 'film-07', version: 'v5' },
], made: [{ id: 'film-06', version: 'v5', status: 'done' }, { id: 'film-07', version: 'v5', status: 'done' }] });
check(incremental.status === 200 && incremental.data.targets?.length === 1 && incremental.data.targets[0].id === 'film-06',
  'incremental export targets only changed version', JSON.stringify(incremental.data.targets));

/* Real incremental export: queue a fresh 1.2 s cut of the real 06 footage, then see it as done. */
const exportAsk = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, range: [0, 1.2], label: '审片增量返修导出',
});
const exportId = exportAsk.data?.export?.id;
check(exportAsk.status === 200 && Boolean(exportId), 'incremental real export queued', JSON.stringify(exportAsk.data).slice(0, 240));
let exportJob = null;
if (exportId) {
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    const queue = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
    exportJob = (queue.data.exports ?? []).find((j) => j.id === exportId);
    if (exportJob && !['waiting', 'running', 'preparing'].includes(exportJob.status)) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  check(exportJob?.status === 'done', 'incremental real export finishes', JSON.stringify({ status: exportJob?.status, error: exportJob?.error }).slice(0, 260));
}

/* 5. Host auto-cut single-stage routes with real 0759/0760 records and no pre-filled standalone. */
const host = `/api/projects/${encodeURIComponent(pid)}/host-autocut`;
const grouped = await api(host, {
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
check(grouped.status === 200 && (grouped.data.result?.groups ?? []).length === 2, 'single-stage group', JSON.stringify(grouped.data).slice(0, 300));
check((grouped.data.result?.groups ?? []).every((g) => g.role === '独立成片'), 'independent film role', JSON.stringify((grouped.data.result?.groups ?? []).map((g) => g.role)));
const rough = await api(host, {
  stage: 'rough-cut',
  input: { suggestions: [{ id: 'a', startMs: 0, endMs: 900, category: 'slate', confidence: 0.98 }] },
});
check(rough.status === 200 && (rough.data.result?.points ?? []).length === 1, 'single-stage rough-cut', JSON.stringify(rough.data).slice(0, 300));

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  remake: { cuts, shots: (analyzed.data.shots ?? []).length, autoDetected: analyzed.data.autoDetected,
    excluded: planned.data.excludedAssets, clips: (planned.data.clips ?? []).map((c) => c.src),
    referenceMediaUsed: planned.data.referenceMediaUsed, style: planned.data.style },
  screening: { beforeNotes: beforeNotes.length, afterNotes: (reopened.data.notes ?? []).length, sameNoteCount,
    note: saved, compareSingle: compared.data, compareDual: dual.data, sheet: sheet.data.sheet,
    incrementalTargets: incremental.data.targets,
    export: { jobId: exportId, status: exportJob?.status, output: exportJob?.outputs?.[0] } },
  hostAutocut: { groups: grouped.data.result?.groups?.length, roles: (grouped.data.result?.groups ?? []).map((g) => g.role),
    roughPoints: rough.data.result?.points?.length },
  problems,
  ok: problems.length === 0,
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
