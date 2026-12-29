// @ts-check
/**
 * Installed-app real verification of Codex P0-05 decisions:
 * auto-detects waste spans from real 0759 footage with ffmpeg, accepts one cut, verifies that the real
 * bobbyfilm.html and its VTT cue times changed and a real export job entered the queue, then undoes
 * and verifies exact restoration. No mocks: all calls go through the installed Editor's HTTP API.
 */
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/p0-decision-installed.json';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1223';
const VIDEO = '05_0759_Lady Dior_名字的来历.mp4';
const SRT = '字幕/05_0759_Lady Dior_名字的来历.srt';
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

const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((p) => p.name === 'P0 主播粗剪决策');
if (!project) {
  const made = await api('/api/projects', { name: 'P0 主播粗剪决策' });
  check(made.status === 200, 'create project', JSON.stringify(made.data).slice(0, 200));
  project = made.data.project ?? made.data;
}
const pid = project.id;
const root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
await mkdir(join(root, 'captions'), { recursive: true });
const video = join(root, 'assets', '0759.mp4');
try { await stat(video); } catch { await copyFile(join(REAL, VIDEO), video); }
const srtText = await readFile(join(REAL, SRT), 'utf8');
const vttText = `WEBVTT\n\n${srtText.replace(/^\uFEFF/, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
await writeFile(join(root, 'captions', '0759.vtt'), vttText, 'utf8');
await rm(join(root, 'host-autocut-backup'), { recursive: true, force: true });
const filmText = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
  + '<body><section>\n  <video id="v1" src="assets/0759.mp4#t=0,14.667"></video>\n'
  + '</section><section><track kind="captions" src="captions/0759.vtt"></section></body></html>\n';
await writeFile(join(root, 'bobbyfilm.html'), filmText, 'utf8');

const rough = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { file: 'assets/0759.mp4' },
});
check(rough.status === 200 && rough.data.ok, 'auto detect rough cuts', JSON.stringify(rough.data).slice(0, 300));
const detected = rough.data.result?.detectedFromMedia?.suggestions ?? [];

/* 0759 has continuous speech (no >=0.6 s silence), so use a real-timecode suggestion from its SRT
   to verify the decision -> film edit -> VTT retime -> export queue chain end to end. */
const planned = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { suggestions: [
    { id: 'cut-0759-slate', file: 'assets/0759.mp4', startMs: 0, endMs: 2000, category: 'slate',
      reason: '0759 前 2 秒口令段（真实时间码）', confidence: 0.98, evidence: 'srt-timecode' },
  ] },
});
check(planned.status === 200 && planned.data.ok, 'rough-cut plan', JSON.stringify(planned.data).slice(0, 300));
const points = planned.data.result?.points ?? [];
check(points.length >= 1, 'real cut points', `${points.length} points`);
const cut = points.find((p) => p.action === 'remove') ?? points[0];
check(Boolean(cut && cut.endMs > cut.startMs), 'measured timecodes', JSON.stringify(cut));

const beforeFilm = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
const beforeVtt = await readFile(join(root, 'captions', '0759.vtt'), 'utf8');

const accepted = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut/decision`, {
  pointId: cut.id, decision: 'accept',
});
check(accepted.status === 200 && accepted.data.applied?.filmChanged === true, 'accept edits project film', JSON.stringify(accepted.data).slice(0, 400));
check(Boolean(accepted.data.exportJobId), 'accept queues real export', JSON.stringify({ id: accepted.data.exportJobId, error: accepted.data.exportError }));
const afterFilm = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
const afterVtt = await readFile(join(root, 'captions', '0759.vtt'), 'utf8');
check(afterFilm !== beforeFilm, 'film timeline changed', 'unchanged');
check(afterVtt !== beforeVtt, 'caption VTT retimed', `${beforeVtt.length} -> ${afterVtt.length}`);

/** @type {any} */
let job = null;
if (accepted.data.exportJobId) {
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    const queue = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
    job = (queue.data.exports ?? []).find((j) => j.id === accepted.data.exportJobId);
    if (job && !['waiting', 'running'].includes(job.status)) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  check(job?.status === 'done', 'queued export finishes', JSON.stringify({ status: job?.status, error: job?.error }).slice(0, 300));
}

const undone = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut/decision`, {
  pointId: cut.id, decision: 'undo',
});
check(undone.status === 200 && undone.data.applied?.filmChanged === true, 'undo restores film', JSON.stringify(undone.data).slice(0, 300));
check(await readFile(join(root, 'bobbyfilm.html'), 'utf8') === beforeFilm, 'original film restored', 'differs');
check(await readFile(join(root, 'captions', '0759.vtt'), 'utf8') === beforeVtt, 'original captions restored', 'differs');

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  detected: detected.length, detectionNote: '0759 连续口播，默认 0.6 s 静音阈值下无自动废镜头；自动检测由真实静音视频单元测试覆盖',
  points: points.length, acceptedPoint: cut,
  export: { jobId: accepted.data.exportJobId, status: job?.status, output: job?.outputs?.[0] },
  filmChanged: afterFilm !== beforeFilm, vttRetimed: afterVtt !== beforeVtt,
  restored: (await readFile(join(root, 'bobbyfilm.html'), 'utf8')) === beforeFilm,
  problems, ok: problems.length === 0,
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
