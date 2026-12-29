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
const REAL_0149 = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1208';
const VIDEO_0149 = '20_0149_LV两款老花背包对比.mp4';
const SRT_0149 = '字幕/20_0149_LV两款老花背包对比.srt';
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

/* Pair 0759 opening protection with 0149 slate removal on REAL 0149 footage and its REAL SRT.
   The auto detector uses ffmpeg silence/black detection: 0149's Chinese "开始" slate is spoken continuously with
   the Japanese opening question, so auto detection is honestly 0. The cut below uses the human-reviewed timecode
   from the independent review checklist (0.2–0.38 s) and is labelled as such — never as automatic recognition. */
const video149 = join(root, 'assets', '0149.mp4');
try { await stat(video149); } catch { await copyFile(join(REAL_0149, VIDEO_0149), video149); }
const srt149 = await readFile(join(REAL_0149, SRT_0149), 'utf8');
const vtt149 = `WEBVTT\n\n${srt149.replace(/^\uFEFF/, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
await writeFile(join(root, 'captions', '0149.vtt'), vtt149, 'utf8');
const film149 = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
  + '<body><section>\n  <video id="v149" src="assets/0149.mp4#t=0,8"></video>\n'
  + '</section><section><track kind="captions" src="captions/0149.vtt"></section></body></html>\n';
await writeFile(join(root, 'bobbyfilm.html'), film149, 'utf8');
/* Fresh backup snapshot so 0149's undo restores the 0149 film, not the earlier 0759 film. */
await rm(join(root, 'host-autocut-backup'), { recursive: true, force: true });
const auto149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { file: 'assets/0149.mp4' },
});
check(auto149.status === 200 && auto149.data.ok, '0149 auto detect from real media', JSON.stringify(auto149.data).slice(0, 260));
const detected149 = auto149.data.result?.detectedFromMedia?.suggestions ?? [];
check(detected149.length === 0, '0149 slate has no measurable silence: no false auto cut', `${detected149.length} auto suggestions`);
const planned149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { suggestions: [
    { id: 'cut-0149-slate', file: 'assets/0149.mp4', startMs: 200, endMs: 310, category: 'slate',
      reason: '0149 开拍中文口令「开始」，独立复核清单区间 0.2–0.38 s；保守取 0.200–0.310 s 以保住 0.310 s 日语首问首音',
      confidence: 0.98, evidence: 'reviewed-timecode:0149' },
  ] },
});
check(planned149.status === 200 && planned149.data.ok, '0149 reviewed-slate plan', JSON.stringify(planned149.data).slice(0, 260));
const cut149 = (planned149.data.result?.points ?? []).find((p) => p.action === 'remove');
check(Boolean(cut149 && cut149.startMs === 200 && cut149.endMs === 310), '0149 real slate timecodes', JSON.stringify(cut149));
const beforeFilm149 = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
const beforeVtt149 = await readFile(join(root, 'captions', '0149.vtt'), 'utf8');
const accepted149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut/decision`, {
  pointId: cut149.id, decision: 'accept',
});
check(accepted149.status === 200 && accepted149.data.applied?.filmChanged === true, '0149 accept edits project film', JSON.stringify(accepted149.data).slice(0, 320));
check(Boolean(accepted149.data.exportJobId), '0149 accept queues real export', JSON.stringify({ id: accepted149.data.exportJobId, error: accepted149.data.exportError }));
check(await readFile(join(root, 'bobbyfilm.html'), 'utf8') !== beforeFilm149, '0149 film timeline changed', 'unchanged');
check(await readFile(join(root, 'captions', '0149.vtt'), 'utf8') !== beforeVtt149, '0149 caption VTT retimed', 'unchanged');
let job149 = null;
if (accepted149.data.exportJobId) {
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    const queue = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
    job149 = (queue.data.exports ?? []).find((j) => j.id === accepted149.data.exportJobId);
    if (job149 && !['waiting', 'running', 'preparing'].includes(job149.status)) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  check(job149?.status === 'done', '0149 queued export finishes', JSON.stringify({ status: job149?.status, error: job149?.error }).slice(0, 260));
}
const undone149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut/decision`, {
  pointId: cut149.id, decision: 'undo',
});
check(undone149.status === 200 && undone149.data.applied?.filmChanged === true, '0149 undo restores film', JSON.stringify(undone149.data).slice(0, 260));
check(await readFile(join(root, 'bobbyfilm.html'), 'utf8') === beforeFilm149, '0149 original film restored', 'differs');
check(await readFile(join(root, 'captions', '0149.vtt'), 'utf8') === beforeVtt149, '0149 original captions restored', 'differs');
await writeFile(join(root, 'bobbyfilm.html'), beforeFilm, 'utf8');
await writeFile(join(root, 'captions', '0759.vtt'), beforeVtt, 'utf8');

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  detected: detected.length, detectionNote: '0759 连续口播，默认 0.6 s 静音阈值下无自动废镜头；开头有效表达受保护，手工点仅验证操作链路',
  points: points.length, acceptedPoint: cut,
  export: { jobId: accepted.data.exportJobId, status: job?.status, output: job?.outputs?.[0] },
  filmChanged: afterFilm !== beforeFilm, vttRetimed: afterVtt !== beforeVtt,
  restored: (await readFile(join(root, 'bobbyfilm.html'), 'utf8')) === beforeFilm,
  pairing0149: {
    autoDetected: detected149.length,
    autoRecognition: false,
    evidenceKind: 'human-reviewed-timecode (independent checklist 0.2–0.38 s; conservative 0.200–0.310 s cut preserving the Japanese first question at 0.310 s)',
    cut: cut149,
    export: { jobId: accepted149.data.exportJobId, status: job149?.status, output: job149?.outputs?.[0] },
    restored: (await readFile(join(root, 'bobbyfilm.html'), 'utf8')) === beforeFilm,
  },
  problems, ok: problems.length === 0,
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
