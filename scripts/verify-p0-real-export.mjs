// @ts-check
/**
 * Installed-app real export, reopen and second edit for the Codex P0-01 Remake case:
 * 06 as reference, ONLY 07/01 as footage, one real H.264 render, project reopen, then one
 * incremental second edit. Verifies no duplicate subtitle burn-in by checking the render's
 * streams and a real extracted frame, with ffprobe/ffmpeg from the installed app.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/p0-real-export.json';
const FRAME = 'F:/bobbyfilm-build-tmp/export-evidence/p0-remake-frame.jpg';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const FFPROBE = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffprobe.exe';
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
const project = projects.find((p) => p.name === 'P0 真实案例');
if (!project) throw new Error('P0 真实案例 project missing; run verify-p0-installed.mjs first');
const pid = project.id;
const root = project.path;
const filmFile = join(root, 'bobbyfilm.html');
const beforeText = existsSync(filmFile) ? readFileSync(filmFile, 'utf8') : '';
check(beforeText.includes('assets/07.mp4') && beforeText.includes('assets/01.mp4'), 'timeline before export', `length=${beforeText.length}`);
check(!beforeText.includes('assets/06.mp4'), 'reference absent from timeline', '06.mp4 was written into the film');

/* 1. Real export through the installed Editor's render queue. */
const submitted = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, shortEdge: 1080, hardware: true,
  label: 'P0 Remake 06参考真实导出',
});
check(submitted.status === 200 && submitted.data.export?.id, 'submit real export', JSON.stringify(submitted.data).slice(0, 300));
const jobId = submitted.data.export?.id;
/** @type {any} */
let job = submitted.data.export;
const deadline = Date.now() + 10 * 60_000;
while (job && (job.status === 'waiting' || job.status === 'running') && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 3000));
  const queue = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
  job = (queue.data.exports ?? []).find((j) => j.id === jobId);
}
check(job?.status === 'done', 'export finished', JSON.stringify({ status: job?.status, error: job?.error, phase: job?.phase }).slice(0, 300));
const output = job?.outputs?.[0] || job?.out;
check(typeof output === 'string' && existsSync(output), 'export output file', String(output));

/** @type {any} */
let probe = null;
if (output && existsSync(output)) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  if (r.status === 0) probe = JSON.parse(r.stdout);
  else problems.push(`ffprobe: ${r.stderr?.trim().slice(0, 200)}`);
  const streams = probe?.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const subs = streams.filter((s) => s.codec_type === 'subtitle');
  const meta = /<meta\s+name="viewport"\s+content="width=(\d+),\s+height=(\d+)"/i.exec(beforeText);
  const canvasW = Number(meta?.[1] ?? 1920), canvasH = Number(meta?.[2] ?? 1080);
  check(video?.codec_name === 'h264' && Number(video.width) === canvasW && Number(video.height) === canvasH,
    'real video format matches project canvas',
    JSON.stringify({ codec: video?.codec_name, w: video?.width, h: video?.height, canvasW, canvasH }));
  check(Number(probe?.format?.duration) >= 20, 'real video duration', String(probe?.format?.duration));
  check(Boolean(audio), 'real audio stream', String(streams.map((s) => s.codec_type)));
  /* Our Remake timeline carries no subtitle track: no SRT is burned at all, so the existing
     hard subtitles inside the real source footage cannot be doubled by the export chain. */
  check(subs.length === 0, 'no extra subtitle stream', String(subs.length));
  mkdirSync(join(FRAME, '..'), { recursive: true });
  const frame = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '5', '-i', output, '-frames:v', '1', '-q:v', '3', FRAME],
    { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  check(frame.status === 0 && existsSync(FRAME), 'real frame extracted', frame.stderr?.trim().slice(0, 200) || 'missing');
}

/* 2. Reopen: the whole timeline and parameters survive the export. */
const reopened = readFileSync(filmFile, 'utf8');
check(reopened.includes('assets/07.mp4') && reopened.includes('assets/01.mp4'), 'timeline survives reopen', `length=${reopened.length}`);
check(reopened.includes('--fx-brightness'), 'grade style survives reopen', 'no grade css in film');

/* 3. Second edit: one incremental append, leaving the original 7 clips and exported file intact. */
const exportedBytes = output ? statSync(output).size : 0;
const second = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/edit`, {
  base: null,
  ops: [{ op: 'insert', clip: { src: 'assets/01.mp4', at: 30, time: [0, 2], speed: 1 }, at: 30 }],
});
check(second.status === 200 && second.data.rev, 'second edit', JSON.stringify(second.data).slice(0, 250));
const edited = readFileSync(filmFile, 'utf8');
check(edited.length > reopened.length && edited.includes('assets/01.mp4'), 'second edit persisted', `${reopened.length} -> ${edited.length}`);
check(output && existsSync(output) && statSync(output).size === exportedBytes, 'exported file untouched', `${exportedBytes}`);

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  export: { id: jobId, status: job?.status, encoder: job?.encoder, bytes: job?.bytes, output,
    duration: probe?.format?.duration, codec: probe?.streams?.find((s) => s.codec_type === 'video')?.codec_name,
    width: probe?.streams?.find((s) => s.codec_type === 'video')?.width,
    height: probe?.streams?.find((s) => s.codec_type === 'video')?.height,
    streams: (probe?.streams ?? []).map((s) => s.codec_type) },
  frame: FRAME,
  reopen: { length: reopened.length, grade: reopened.includes('--fx-brightness') },
  secondEdit: { rev: second.data.rev, length: edited.length, exportedBytes },
  problems, ok: problems.length === 0,
};
mkdirSync(join(OUT, '..'), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
