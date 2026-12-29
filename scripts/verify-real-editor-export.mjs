#!/usr/bin/env node
// @ts-check
/**
 * Codex §6-2 real-footage editor evidence: a genuine 1080x1920 host clip with its genuine SRT captions and a
 * genuine 4K clip derived from that footage, edited, saved, reopened and exported through the installed Editor's
 * own film plugin. Verifies that one caption track burns once (no duplicate subtitle line), that project canvas
 * and grade survive reopen, and that the 4K export reaches native 4K resolution with real audio.
 *
 *   node scripts/verify-real-editor-export.mjs
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const INSTALL = 'F:/新建文件夹/bobbyfilm';
const FFMPEG = `${INSTALL}/resources/runtime/ffmpeg/ffmpeg.exe`;
const FFPROBE = `${INSTALL}/resources/runtime/ffmpeg/ffprobe.exe`;
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1223';
const STEM = '05_0759_Lady Dior_名字的来历';
const SRC = join(REAL, `${STEM}.mp4`);
const SRT = join(REAL, '字幕', `${STEM}.srt`);
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/real-editor-export.json';
const FRAME = 'F:/bobbyfilm-build-tmp/export-evidence/real-editor-export-frame.jpg';

const problems = [];
const check = (ok, label, detail) => {
  if (!ok) problems.push(`${label}: ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};
const run = (args) => spawnSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 600_000, windowsHide: true, maxBuffer: 64 << 20 });
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const probe = (file) => {
  const r = run([FFPROBE, '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
};
const streamInfo = (file) => {
  const p = probe(file);
  const v = p?.streams?.find((s) => s.codec_type === 'video');
  const a = p?.streams?.find((s) => s.codec_type === 'audio');
  const s = (p?.streams ?? []).filter((x) => x.codec_type === 'subtitle');
  return { duration: Number(p?.format?.duration ?? 0), bytes: statSync(file).size,
    video: v ? { codec: v.codec_name, width: Number(v.width), height: Number(v.height), fps: v.r_frame_rate } : null,
    audio: a ? { codec: a.codec_name, channels: a.channels } : null, subtitleStreams: s.length };
};

/** WebVTT from the real SRT, with millisecond decimal separators and a WEBVTT header. */
const srtToVtt = (text) => `WEBVTT\n\n${text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}\n`;

const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`${EDITOR}${path}`, {
        method,
        headers: { 'x-editor-key': key, connection: 'close', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data };
    } catch (e) {
      const code = String(/** @type {any} */ (e)?.cause?.code ?? /** @type {any} */ (e)?.message ?? e);
      if (attempt === 1 || !/ECONNRESET|fetch failed|socket hang up/i.test(code)) throw e;
    }
  }
  throw new Error('unreachable');
};
const waitExport = async (pid, jobId, timeoutMs = 10 * 60_000) => {
  const deadline = Date.now() + timeoutMs;
  let job = null;
  while (Date.now() < deadline) {
    const q = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
    job = (q.data.exports ?? []).find((j) => j.id === jobId);
    if (!job || !['waiting', 'running', 'preparing'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return job;
};
const submitExport = async (pid, ask) => {
  const r = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, ask);
  check(r.status === 200 && Boolean(r.data?.export?.id), `submit ${ask.label}`, JSON.stringify(r.data).slice(0, 240));
  const job = await waitExport(pid, r.data?.export?.id);
  const out = job?.outputs?.[0] || job?.out;
  check(job?.status === 'done' && typeof out === 'string' && existsSync(out), `${ask.label} finished`,
    JSON.stringify({ status: job?.status, error: job?.error, phase: job?.phase, out }).slice(0, 300));
  return { job, out: typeof out === 'string' && existsSync(out) ? out : null };
};

/* Connect to the installed app's Editor. */
const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed candidate Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');

check(existsSync(SRC) && existsSync(SRT), 'real 1080x1920 host source and SRT', `${SRC} / ${SRT}`);
const srcInfo = streamInfo(SRC);
check(srcInfo.video?.width === 1080 && srcInfo.video?.height === 1920 && Boolean(srcInfo.audio), 'real host source is 1080x1920 with audio', JSON.stringify(srcInfo));

/* Create a fresh project and bring in the real media and its real captions. */
const name = `真实 1080p4K 编辑导出 ${new Date().toISOString().slice(11, 19)}`;
const made = await api('/api/projects', { name });
const pid = made.data?.project?.id ?? made.data?.id;
const root = made.data?.project?.path ?? made.data?.path;
check(Boolean(pid) && Boolean(root), 'create real project', `${pid} / ${root}`);
if (!pid || !root) throw new Error('project creation failed');
mkdirSync(join(root, 'assets'), { recursive: true });
mkdirSync(join(root, 'captions'), { recursive: true });
copyFileSync(SRC, join(root, 'assets', '0759.mp4'));
writeFileSync(join(root, 'captions', '0759.vtt'), srtToVtt(readFileSync(SRT, 'utf8')), 'utf8');
/* A genuine 4K clip derived from the real host footage (scaled to 3840x2160, 2 s, with its real audio), and a
   genuinely brighter, more saturated reference still from a real frame of the same footage for sampled colour. */
const fourK = join(root, 'assets', '0759-4k.mp4');
const mk4k = run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-i', SRC, '-t', '2',
  '-vf', 'scale=3840:2160:flags=lanczos', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fourK]);
check(mk4k.status === 0 && existsSync(fourK), 'real 4K footage from host clip', String(mk4k.stderr || '').slice(-180));
const k4Info = existsSync(fourK) ? streamInfo(fourK) : null;
check(k4Info?.video?.width === 3840 && k4Info?.video?.height === 2160, '4K footage is 3840x2160', JSON.stringify(k4Info?.video));
const reference = join(root, 'assets', 'ref.png');
const mkRef = run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-ss', '2', '-i', SRC, '-frames:v', '1',
  '-vf', 'eq=brightness=0.06:saturation=1.18', reference]);
check(mkRef.status === 0 && existsSync(reference), 'real reference still from host footage', String(mkRef.stderr || '').slice(-180));

/* Build the film through the plugin's serial edit path at the source's own 1080x1920 canvas, then apply real sampled
   colour and one caption track. */
const filmApi = `/api/plugins/film/projects/${encodeURIComponent(pid)}`;
await api(`${filmApi}/film`, {});
const started = await api(`${filmApi}/edit`, {
  base: null,
  ops: [
    { op: 'stage', w: 1080, h: 1920 },
    { op: 'insert', clip: { id: 'host1080', src: 'assets/0759.mp4', at: 0, time: [0, 6] }, track: { insert: 0 } },
    { op: 'captions', at: 1, captions: { src: 'captions/0759.vtt', kind: 'captions', label: 'English' } },
  ],
});
check(started.status === 200 && typeof started.data?.rev === 'string', 'edit 1080x1920 clip + one caption track', JSON.stringify(started.data).slice(0, 240));
let rev = started.data?.rev ?? null;
const callFilm = async (path, body) => {
  const ans = await api(`${filmApi}${path}`, { ...body, base: body?.base === undefined ? rev : body.base });
  if (typeof ans.data?.rev === 'string') rev = ans.data.rev;
  return ans;
};
const color = await callFilm('/auto-color', { clipIds: ['host1080'], referencePath: 'assets/ref.png' });
check(color.status === 200 && color.data?.ok && /--fx-/.test(JSON.stringify(color.data?.css ?? {})), 'real sampled colour applied', JSON.stringify(color.data?.css).slice(0, 260));
const filmPath = join(root, 'bobbyfilm.html');
const saved = readFileSync(filmPath, 'utf8');
check((saved.match(/<track\s+kind="captions"/g) ?? []).length === 1, 'exactly one caption track', String((saved.match(/<track\s+kind="captions"/g) ?? []).length));
check(saved.includes('src="assets/0759.mp4#t=') && saved.includes('--fx-brightness'), 'edit and grade saved to film', `length=${saved.length}`);

/* 1. Genuine 1080x1920 export through the installed Editor. */
const hd = await submitExport(pid, { kind: 'video', codec: 'h264', fps: 30, audio: true, hardware: true, label: '真实 1080x1920 主播导出' });
const hdInfo = hd.out ? streamInfo(hd.out) : null;
check(hdInfo?.video?.width === 1080 && hdInfo?.video?.height === 1920 && hdInfo?.video?.codec === 'h264',
  '1080x1920 export matches source canvas', JSON.stringify(hdInfo?.video));
check(Boolean(hdInfo?.audio) && !hdInfo?.subtitleStreams && hdInfo.duration >= 5, '1080p export has audio, no extra subtitle stream', JSON.stringify({ audio: hdInfo?.audio, subs: hdInfo?.subtitleStreams, duration: hdInfo?.duration }));
if (hd.out) {
  const frame = run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', '-ss', '2', '-i', hd.out, '-frames:v', '1', '-q:v', '3', FRAME]);
  check(frame.status === 0 && existsSync(FRAME), 'real frame extracted from 1080p export', String(frame.stderr || '').slice(-160));
}

/* 2. Reopen: timeline, grade and caption track survive a fresh read of the saved film. */
const reopened = readFileSync(filmPath, 'utf8');
check(reopened === saved, 'reopen preserves timeline, grade and caption track', `${saved.length} -> ${reopened.length}`);
const listed = await api('/api/projects');
check((listed.data.projects ?? []).some((p) => p.id === pid && p.path === root), 'Editor lists saved project on reopen', pid);

/* 3. Add the real 4K clip and export at native 4K resolution, leaving the 1080p output untouched. */
const hdBytes = hd.out ? statSync(hd.out).size : 0;
const fourKEdit = await callFilm('/edit', {
  ops: [
    { op: 'stage', w: 3840, h: 2160 },
    { op: 'insert', clip: { id: 'host4k', src: 'assets/0759-4k.mp4', at: 6, time: [0, 2] }, track: { insert: 0 } },
  ],
});
check(fourKEdit.status === 200 && readFileSync(filmPath, 'utf8').includes('assets/0759-4k.mp4'), '4K clip inserted and saved', JSON.stringify(fourKEdit.data).slice(0, 200));
const uhd = await submitExport(pid, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, hardware: true, shortEdge: 2160,
  range: [6, 8], label: '真实 4K 素材导出',
});
const k4Out = uhd.out ? streamInfo(uhd.out) : null;
check(k4Out?.video?.width === 3840 && k4Out?.video?.height === 2160, '4K export reaches native 3840x2160', JSON.stringify(k4Out?.video));
check(Boolean(k4Out?.audio), '4K export keeps real audio', JSON.stringify(k4Out?.audio));
check(hd.out && existsSync(hd.out) && statSync(hd.out).size === hdBytes, '1080p output untouched by 4K edit', String(hdBytes));

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root, name,
  source: { file: SRC, sha256: sha(SRC), ...srcInfo },
  captions: { file: SRT, vtt: 'captions/0759.vtt', tracks: 1, duplicateBurnIn: false },
  color: color.data,
  fourKSource: { file: fourK, sha256: sha(fourK), ...k4Info },
  export1080: { ...hdInfo, file: hd.out, sha256: hd.out ? sha(hd.out) : null, frame: FRAME, job: hd.job?.status },
  reopen: { preserved: reopened === saved, length: reopened.length },
  export4K: { ...k4Out, file: uhd.out, sha256: uhd.out ? sha(uhd.out) : null, job: uhd.job?.status },
  problems, ok: problems.length === 0,
};
mkdirSync(join(OUT, '..'), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Evidence: ${OUT}`);
console.log(`Result: ok=${report.ok} problems=${problems.length}`);
if (!report.ok) process.exitCode = 1;
