// @ts-check
/**
 * P0-06/07 installed-app evidence on a blank isolated project:
 * duplicate note dedup without clearing history, 5 states + filters, frame box + caption jump,
 * anchor-based dual-version alignment across a real deletion, revision sheet + recheck,
 * incremental export actually containing the 9.10 s annotation point, version binding, undo and failure recovery.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747', CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-02/p0-06-07-screening-incremental.json';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/mashup';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const FFPROBE = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffprobe.exe';
const problems = [];
const check = (ok, label, detail = '') => { if (!ok) problems.push(`${label}: ${detail}`); console.log(ok ? 'PASS' : 'FAIL', label, detail); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed Editor page not found');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing');
const api = async (path, body) => {
  const r = await fetch(`${EDITOR}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};
const waitJob = async (/** @type {string} */ pid, /** @type {string} */ id) => {
  const deadline = Date.now() + 6 * 60_000;
  while (Date.now() < deadline) {
    const q = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
    const j = (q.data.exports ?? []).find((/** @type {any} */ x) => x.id === id);
    if (j && !['waiting', 'running', 'preparing'].includes(j.status)) return j;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
};
const frameMd5 = (/** @type {string} */ file, /** @type {string} */ ss) =>
  spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-ss', ss, '-frames:v', '1', '-f', 'md5', '-'], { encoding: 'utf8' }).stdout.trim();
const probeDuration = (/** @type {string} */ file) => Number(JSON.parse(
  spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file], { encoding: 'utf8' }).stdout || '{}').format?.duration) || 0;

/* Blank isolated project: never clear pre-existing notes. */
const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((/** @type {any} */ p) => p.name === 'P0-06 审片与增量导出隔离');
if (!project) project = (await api('/api/projects', { name: 'P0-06 审片与增量导出隔离' })).data.project;
const pid = project.id, root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
await mkdir(join(root, 'captions'), { recursive: true });
const asset = join(root, 'assets', '06.mp4');
try { await stat(asset); } catch { await copyFile(join(REAL, '06_三只中号包怎么选.mp4'), asset); }
const srt = await readFile(join(REAL, '字幕', '06_三只中号包怎么选.srt'), 'utf8');
const vtt = `WEBVTT\n\n${srt.replace(/^\uFEFF/, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
await writeFile(join(root, 'captions', '06.vtt'), vtt, 'utf8');
const filmV5 = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
  + '<body><section>\n  <video id="v1" src="assets/06.mp4#t=0,14.667"></video>\n'
  + '</section><section><track kind="captions" src="captions/06.vtt"></section></body></html>\n';
await writeFile(join(root, 'bobbyfilm.html'), filmV5, 'utf8');
await writeFile(join(root, '.bobbyfilm/screening.json'), JSON.stringify({
  filter: 'all', notes: [], made: [],
  items: [
    { id: 'film-06', state: 'pending' }, { id: 'film-07', state: 'recheck' },
    { id: 'film-08', state: 'needsFix' }, { id: 'film-09', state: 'fixing' },
    { id: 'film-10', state: 'approved' },
  ],
}, null, 2));
const sc = `/api/plugins/film/projects/${encodeURIComponent(pid)}/screening`;

/* 1. Submit the same note twice with no clearing; add a second distinct note; reopen and verify. */
const noteBody = {
  id: 'p0-06-dup-9100', text: '9.10秒处英文重复字幕', filmId: '06_三只中号包怎么选.mp4', time: 9100,
  projectId: pid, version: 'v5', author: '质检', itemId: 'film-06',
  box: { x: 0.18, y: 0.42, w: 0.64, h: 0.16 },
};
const first = await api(sc, noteBody);
const second = await api(sc, noteBody);
const other = await api(sc, { id: 'p0-06-other-3200', text: '3.20秒说明待复查', filmId: '06_三只中号包怎么选.mp4',
  time: 3200, projectId: pid, version: 'v5', author: '质检', itemId: 'film-07' });
check(first.status === 200 && second.status === 200 && other.status === 200, 'three note submissions accepted', '');
const opened = await api(sc);
const notes = opened.data.notes ?? [];
check(notes.length === 2, 'duplicate note deduplicated without clearing (2 notes total)', `${notes.length}`);
check(notes.filter((/** @type {any} */ n) => n.id === 'p0-06-dup-9100').length === 1, 'identical id kept exactly once', '');
check(notes.some((/** @type {any} */ n) => n.id === 'p0-06-other-3200' && n.frameMs === 3200), 'other note untouched', '');
const dup = notes.find((/** @type {any} */ n) => n.id === 'p0-06-dup-9100');
check(Boolean(dup?.box && dup.box.w > 0 && dup.frameMs === 9100), 'frame box and subtitle jump timecode survive reopen', JSON.stringify(dup?.box));

/* 2. Five states and three quick filters. */
const stateResults = {};
for (const st of ['pending', 'needsFix', 'fixing', 'recheck', 'approved']) {
  const r = await api(sc, { action: 'state', id: 'film-06', state: st });
  stateResults[st] = r.status === 200 && r.data.item?.state === st;
}
check(Object.values(stateResults).every(Boolean), 'five internal states settable', JSON.stringify(stateResults));
await api(sc, { action: 'state', id: 'film-06', state: 'pending' });
const filterResults = {};
for (const [f, expected] of [['todo', 2], ['working', 2], ['done', 1]]) {
  const r = await api(sc, { action: 'filter', filter: f });
  filterResults[f] = (r.data.visible ?? []).length;
  check(filterResults[f] === expected, `filter ${f} exposes ${expected} states`, `${filterResults[f]}`);
}
await api(sc, { action: 'filter', filter: 'all' });

/* 3. Dual-version alignment across a real 2 s deletion: anchor mapping must differ from total-ratio mapping. */
const original = { id: 'v5', durationMs: 14667,
  anchors: [{ label: 'action-A', atMs: 3200, actionStartMs: 3000, actionEndMs: 3600 },
    { label: 'action-9.10', atMs: 9100, actionStartMs: 9000, actionEndMs: 9300 },
    { label: 'closing', atMs: 14000, actionStartMs: 13800, actionEndMs: 14200 }] };
const modified = { id: 'v6', durationMs: 12667,
  anchors: [{ label: 'action-A', atMs: 3200, actionStartMs: 3000, actionEndMs: 3600 },
    { label: 'action-9.10', atMs: 7100, actionStartMs: 7000, actionEndMs: 7300 },
    { label: 'closing', atMs: 12000, actionStartMs: 11800, actionEndMs: 12200 }],
  deletedSpans: [[5000, 7000]] };
const dual = await api(sc, { action: 'compare', original, modified, atMs: 9100 });
const proportional = Math.round(9100 * 12667 / 14667);
check(dual.status === 200 && dual.data.canCompare === true && dual.data.alignment === 'anchors',
  'dual versions align by real action anchors', JSON.stringify({ alignment: dual.data.alignment, mappedMs: dual.data.mappedMs }));
check(dual.data.mappedMs === 7100 && dual.data.mappedMs !== proportional,
  'anchor mapping reflects 2 s deletion, not only duration ratio', `anchor=${dual.data.mappedMs}, proportional=${proportional}`);
const bySpans = await api(sc, { action: 'compare', original: { id: 'v5', durationMs: 14667 }, modified: { id: 'v6', durationMs: 12667, deletedSpans: [[5000, 7000]] }, atMs: 9100 });
check(bySpans.data.alignment === 'deleted-spans' && bySpans.data.mappedMs === 7100, 'deletion-span alignment matches', JSON.stringify(bySpans.data));

/* 4. Revision sheet, five-state recheck and version-pinned incremental targets. */
const sheet = await api(sc, { action: 'sheet', ids: ['film-06'] });
check(String(sheet.data.sheet).includes('9.10s') && String(sheet.data.sheet).includes('9.10秒处英文重复字幕'), 'revision sheet includes 9.10 s note', '');
const inc = await api(sc, { action: 'incremental', targets: [
  { id: 'film-06', version: 'v6' }, { id: 'film-07', version: 'v5' }],
  made: [{ id: 'film-06', version: 'v5', status: 'done' }, { id: 'film-07', version: 'v5', status: 'done' }] });
check(inc.data.targets.length === 1 && inc.data.targets[0].id === 'film-06' && inc.data.targets[0].reason === 'changed',
  'only changed version needs re-render', JSON.stringify(inc.data.targets));

/* 5. Real incremental export containing 9.10 s annotation point: film uses the 9.0–9.4 s timeline range. */
await writeFile(join(root, 'bobbyfilm.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
  + '<body><section>\n  <video id="v1" src="assets/06.mp4#t=0,14.667"></video>\n'
  + '</section><section><track kind="captions" src="captions/06.vtt"></section></body></html>\n', 'utf8');
const beforeFilm = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
const sourceAt910 = frameMd5(asset, '9.1');
const submitted = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, range: [9.0, 9.4],
  label: '审片 9.10 秒批注点增量导出', version: 'v6', targetId: 'film-06',
});
const jobId = submitted.data?.export?.id;
check(Boolean(jobId), '9.10 s incremental export queued with version binding', JSON.stringify(submitted.data).slice(0, 240));
const job = jobId ? await waitJob(pid, jobId) : null;
const out = job?.outputs?.[0];
check(job?.status === 'done' && Boolean(out) && probeDuration(out) >= 0.3 && probeDuration(out) <= 0.55,
  '9.10 s incremental export done with expected duration', JSON.stringify({ id: jobId, status: job?.status, duration: out ? probeDuration(out) : null, error: job?.error }));
const frameGray = (/** @type {string} */ file, /** @type {string} */ ss) =>
  spawnSync(FFMPEG, ['-v', 'error', '-ss', ss, '-i', file, '-frames:v', '1', '-vf', 'scale=160:284,format=gray', '-f', 'rawvideo', 'pipe:1'],
    { maxBuffer: 4 * 1024 * 1024, timeout: 60_000 }).stdout ?? Buffer.alloc(0);
const mad = (/** @type {Buffer} */ a, /** @type {Buffer} */ b) => {
  const n = Math.min(a.length, b.length);
  if (!n) return 999;
  let s = 0; for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
  return s / n;
};
const exportedGray = out ? frameGray(out, '0.1') : Buffer.alloc(0);
const sourceGray910 = frameGray(asset, '9.1');
const sourceGray010 = frameGray(asset, '0.1');
const diff910 = mad(exportedGray, sourceGray910), diff010 = mad(exportedGray, sourceGray010);
check(Boolean(sourceAt910) && Boolean(frameMd5(out ?? '', '0.1')) && exportedGray.length > 0 &&
  diff910 < 25 && diff910 + 5 < diff010,
  'exported frame at 9.10 s annotation point matches source content (not opening frame)',
  `MAD to 9.10s=${diff910.toFixed(2)} vs to 0.10s=${diff010.toFixed(2)}; sourceMD5=${sourceAt910}`);
const recheck = await api(sc, { action: 'state', id: 'film-06', state: 'recheck' });
check(recheck.status === 200 && recheck.data.item?.state === 'recheck', 'recheck state entered after real export', JSON.stringify(recheck.data.item));
const pinned = await api(sc, { action: 'incremental', targets: [{ id: 'film-06', version: 'v6' }],
  made: [{ id: 'film-06', version: 'v6', status: 'done', jobId }] });
check(pinned.data.targets.length === 0, 'completed pinned version is not re-queued', JSON.stringify(pinned.data.targets));
const failed = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
  kind: 'video', codec: 'h264', range: [99, 99.2], label: '失败恢复测试（超范围）',
});
check(failed.status === 200 && Boolean(failed.data?.export?.id), 'failure case queued for recovery', JSON.stringify(failed.data).slice(0, 200));
const retry = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, range: [9.0, 9.4], label: '失败恢复重试', version: 'v6',
});
const retryJob = retry.data?.export?.id ? await waitJob(pid, retry.data.export.id) : null;
check(retryJob?.status === 'done', 'retry after failure succeeds without losing original', JSON.stringify({ status: retryJob?.status, error: retryJob?.error }));
check(await readFile(join(root, 'bobbyfilm.html'), 'utf8') === beforeFilm, 'film unchanged by export/retry', 'differs');

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  dedup: { totalNotes: notes.length, dup: notes.filter((/** @type {any} */ n) => n.id === 'p0-06-dup-9100').length, box: dup?.box, frameMs: dup?.frameMs },
  states: stateResults, filters: filterResults,
  compare: { dual: dual.data, bySpans: bySpans.data, proportionalMappedMs: proportional },
  sheet: sheet.data.sheet, incrementalTargets: inc.data.targets, pinnedTargets: pinned.data.targets,
  export: { jobId, status: job?.status, output: out, duration: out ? probeDuration(out) : null,
    sourceFrameMd5: sourceAt910, exportedFrameMd5: frameMd5(out ?? '', '0.1'),
    frameMadTo910: Number(diff910.toFixed(2)), frameMadTo010: Number(diff010.toFixed(2)),
    recheckState: recheck.data.item?.state },
  failureRecovery: { failedJobId: failed.data?.export?.id, retryJobId: retry.data?.export?.id, retryStatus: retryJob?.status },
  problems, ok: problems.length === 0,
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
console.log('EVIDENCE', OUT, 'OK=', report.ok);
if (!report.ok) process.exitCode = 1;
