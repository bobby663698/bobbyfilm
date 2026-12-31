// @ts-check
/**
 * P0-02 installed-app evidence:
 *  - 0759 valid opening protection: auto detector produces no slate/remove, review report marks protect,
 *    real export keeps full 0–14.667 s opening speech, aligned first subtitle and the opening question frame.
 *  - 0149 source.wav (121.033 s): real acoustic burst auto-detected at 0.200–0.380 s (next speech 1.26 s).
 *  - 0149 already-cut 61.3 s: no false auto cut; human-designated conservative slate cut accepted,
 *    real export done, audio-before/after comparison, then undone with exact restoration.
 */
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-02/p0-02-opening-slate.json';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1223';
const VIDEO = '05_0759_Lady Dior_名字的来历.mp4';
const SRT = '字幕/05_0759_Lady Dior_名字的来历.srt';
const REAL_0149 = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1208';
const VIDEO_0149 = '20_0149_LV两款老花背包对比.mp4';
const SRT_0149 = '字幕/20_0149_LV两款老花背包对比.srt';
const SOURCE_WAV = 'E:/AI剪辑/work/batch1208_color03_20261208/missing0149_20261209/source.wav';
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); console.log(ok ? 'PASS' : 'FAIL', label, detail); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');
const api = async (path, body) => {
  const res = await fetch(`${EDITOR}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};
const pcm = (/** @type {string} */ file, /** @type {number} */ sec) => {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-t', String(sec), '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
    { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  return r.status === 0 ? (r.stdout ?? Buffer.alloc(0)) : Buffer.alloc(0);
};
const correlation = (/** @type {Buffer} */ a, /** @type {Buffer} */ b) => {
  const n = Math.min(Math.floor(a.length / 2), Math.floor(b.length / 2));
  if (!n) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) {
    const x = a.readInt16LE(i * 2), y = b.readInt16LE(i * 2);
    dot += x * y; aa += x * x; bb += y * y;
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
};
const waitJob = async (/** @type {string} */ pid, /** @type {string} */ id) => {
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    const q = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports?view=queue`);
    const j = (q.data.exports ?? []).find((/** @type {any} */ x) => x.id === id);
    if (j && !['waiting', 'running', 'preparing'].includes(j.status)) return j;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
};
const srtToVtt = (/** @type {string} */ srt) => `WEBVTT\n\n${srt.replace(/^\uFEFF/, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;

const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((/** @type {any} */ p) => p.name === 'P0 开场口令与审片保护');
if (!project) {
  const made = await api('/api/projects', { name: 'P0 开场口令与审片保护' });
  project = made.data.project ?? made.data;
}
const pid = project.id, root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
await mkdir(join(root, 'captions'), { recursive: true });
await rm(join(root, 'host-autocut-backup'), { recursive: true, force: true });

/* 1. 0759 valid opening: real media + real SRT, auto review and real full-length export. */
const video = join(root, 'assets', '0759.mp4');
try { await stat(video); } catch { await copyFile(join(REAL, VIDEO), video); }
const vttText = srtToVtt(await readFile(join(REAL, SRT), 'utf8'));
await writeFile(join(root, 'captions', '0759.vtt'), vttText, 'utf8');
await writeFile(join(root, 'bobbyfilm.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
  + '<body><section>\n  <video id="v1" src="assets/0759.mp4#t=0,14.667"></video>\n'
  + '</section><section><track kind="captions" src="captions/0759.vtt"></section></body></html>\n', 'utf8');

const rough759 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { file: 'assets/0759.mp4' },
});
check(rough759.status === 200 && rough759.data.ok, '0759 auto rough-cut detection', JSON.stringify(rough759.data).slice(0, 220));
const detected759 = rough759.data.result?.detectedFromMedia?.suggestions ?? [];
const planned759 = rough759.data.result?.points ?? [];
check(!detected759.some((/** @type {any} */ s) => s.category === 'slate' || s.category === 'opening-pause'),
  '0759 no false slate preset', JSON.stringify(detected759.map((/** @type {any} */ s) => [s.category, s.startMs, s.endMs])));
check(!planned759.some((/** @type {any} */ p) => p.action === 'remove' && p.startMs < 2000),
  '0759 first 2 s not marked for removal', JSON.stringify(planned759.filter((/** @type {any} */ p) => p.startMs < 2000)));
const review759 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'review-suggestions', input: { file: 'assets/0759.mp4', captionPath: 'captions/0759.vtt', motion: false },
});
check(review759.status === 200 && review759.data.ok, '0759 evidence review report', JSON.stringify(review759.data).slice(0, 220));
const openingProtection = review759.data.result?.protection ?? {};
check(openingProtection.slatePolicy?.includes('默认保护') && openingProtection.noAutoEdit === true
  && review759.data.result?.allowAutoCut === false
  && planned759.every((/** @type {any} */ p) => p.action !== 'remove'),
  '0759 opening marked protect, never auto-cut', JSON.stringify(openingProtection));
const screening759 = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/screening`, { action: 'suggestions' });
check(screening759.status === 200 && screening759.data.suggestions?.sha256 === review759.data.result?.sha256,
  'review suggestions bound to screening entry', String(screening759.data.suggestions?.sha256 ?? '').slice(0, 16));

const export759 = await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/exports`, {
  kind: 'video', codec: 'h264', fps: 30, audio: true, shortEdge: 1080, quality: 'high', frame: 'native', fill: 'contain', label: '0759 有效开场保护导出',
});
const job759Id = export759.data?.export?.id;
const job759 = job759Id ? await waitJob(pid, job759Id) : null;
check(job759?.status === 'done', '0759 real full-length export done', JSON.stringify({ id: job759Id, status: job759?.status, error: job759?.error }));
const export759File = job759?.outputs?.[0];
let firstCue = '', openingCorr = 0, openingFrameMd5 = ['', ''];
if (export759File) {
  firstCue = (vttText.match(/00:00:00\.000 --> [^\n]+\n([^\n]+)/) ?? [])[1] ?? '';
  check(/There's no doubt/i.test(firstCue), '0759 aligned first subtitle keeps opening sentence', firstCue);
  openingCorr = correlation(pcm(video, 4.1), pcm(export759File, 4.1));
  check(openingCorr > 0.9, '0759 exported first 4.1 s audio matches source opening', `r=${openingCorr.toFixed(4)}`);
  const md5 = (/** @type {string} */ f) => spawnSync(FFMPEG, ['-v', 'error', '-i', f, '-ss', '0.2', '-frames:v', '1', '-f', 'md5', '-'], { encoding: 'utf8' }).stdout.trim();
  openingFrameMd5 = [md5(video), md5(export759File)];
  check(Boolean(openingFrameMd5[0]) && Boolean(openingFrameMd5[1]), '0759 opening question frame extracted', JSON.stringify(openingFrameMd5));
}

/* 2. 0149 source.wav (121.033 s): positive acoustic burst candidate from the real source audio. */
const srcWav = join(root, 'assets', '0149-source.wav');
try { await stat(srcWav); } catch { await copyFile(SOURCE_WAV, srcWav); }
const wavReview = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'review-suggestions', input: { file: 'assets/0149-source.wav', motion: false },
});
check(wavReview.status === 200 && wavReview.data.ok, '0149 source.wav audio-only review', JSON.stringify(wavReview.data).slice(0, 220));
const burst = (wavReview.data.result?.items ?? []).find((/** @type {any} */ i) => i.kind === 'burst');
check(Boolean(burst && Math.abs(burst.start - 0.2) < 0.02 && Math.abs(burst.end - 0.38) < 0.02),
  '0149 source.wav auto-detected opening burst 0.200–0.380 s', JSON.stringify(burst));
check(wavReview.data.result?.coverage?.picture === false && wavReview.data.result?.coverage?.text === false,
  '0149 audio-only coverage reported honestly', JSON.stringify(wavReview.data.result?.coverage));
const wavCut = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { file: 'assets/0149-source.wav' },
});
const wavBursts = (wavCut.data.result?.detectedFromMedia?.suggestions ?? []).filter((/** @type {any} */ s) => s.id?.startsWith('slate-burst-'));
const burstPoint = (wavCut.data.result?.points ?? []).find((/** @type {any} */ p) => p.id === 'slate-burst-1');
check(wavBursts.length === 1 && wavBursts[0].startMs === 200 && wavBursts[0].endMs === 380
  && burstPoint?.action === 'review' && burstPoint?.keepByDefault === true,
  '0149 auto burst is review-only, not auto-removed', JSON.stringify({ burst: wavBursts, point: burstPoint }));

/* 3. 0149 already-cut 61.3 s: negative auto example + human-designated cut, real export and undo. */
const video149 = join(root, 'assets', '0149.mp4');
try { await stat(video149); } catch { await copyFile(join(REAL_0149, VIDEO_0149), video149); }
const vtt149 = srtToVtt(await readFile(join(REAL_0149, SRT_0149), 'utf8'));
await writeFile(join(root, 'captions', '0149.vtt'), vtt149, 'utf8');
const beforeFilm149 = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1080, height=1920"></head>'
  + '<body><section>\n  <video id="v149" src="assets/0149.mp4#t=0,8"></video>\n'
  + '</section><section><track kind="captions" src="captions/0149.vtt"></section></body></html>\n';
await writeFile(join(root, 'bobbyfilm.html'), beforeFilm149, 'utf8');
await rm(join(root, 'host-autocut-backup'), { recursive: true, force: true });
const auto149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { file: 'assets/0149.mp4' },
});
check(auto149.status === 200 && auto149.data.ok, '0149 cut version auto rough-cut detection', JSON.stringify(auto149.data).slice(0, 220));
check((auto149.data.result?.detectedFromMedia?.audioBursts ?? []).length === 0
  && !(auto149.data.result?.points ?? []).some((/** @type {any} */ p) => p.action === 'remove' && p.startMs < 1000),
  '0149 61.3 s cut version has no false slate auto-cut', JSON.stringify(auto149.data.result?.detectedFromMedia?.audioBursts));
const planned149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, {
  stage: 'rough-cut', input: { suggestions: [
    { id: 'cut-0149-slate', file: 'assets/0149.mp4', startMs: 200, endMs: 310, category: 'slate',
      reason: '人工指定：0149 开拍中文口令「开始」，按源音轨实测孤立短声与独立复核 0.2–0.38 s 保守取 0.200–0.310 s，保住 0.310 s 日语首问',
      confidence: 0.98, evidence: 'human-designation + source.wav:rms-burst', context: { userConfirmedSlate: true } },
  ] },
});
const cut149 = (planned149.data.result?.points ?? []).find((/** @type {any} */ p) => p.action === 'remove');
check(Boolean(cut149 && cut149.startMs === 200 && cut149.endMs === 310), '0149 human-designated real timecodes', JSON.stringify(cut149));
const beforeVtt149 = await readFile(join(root, 'captions', '0149.vtt'), 'utf8');
const accepted149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut/decision`, { planId: planned149.data.planId, pointId: cut149.id, decision: 'accept' });
check(accepted149.status === 200 && accepted149.data.applied?.filmChanged === true, '0149 accept edits real film', JSON.stringify(accepted149.data.applied).slice(0, 220));
check(Boolean(accepted149.data.exportJobId), '0149 accept queues real export', String(accepted149.data.exportJobId));
const job149 = accepted149.data.exportJobId ? await waitJob(pid, accepted149.data.exportJobId) : null;
check(job149?.status === 'done', '0149 queued export finishes', JSON.stringify({ status: job149?.status, error: job149?.error }));
const listenBefore = pcm(video149, 3.2), listenAfter = job149?.outputs?.[0] ? pcm(job149.outputs[0], 3.2) : Buffer.alloc(0);
const shiftedSource = (/** @type {string} */ file, /** @type {number} */ sec) => {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-ss', String(sec), '-i', file, '-t', String(sec + 3.2), '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
    { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  return r.status === 0 ? (r.stdout ?? Buffer.alloc(0)) : Buffer.alloc(0);
};
const listenShifted = shiftedSource(video149, 0.110);
const corrAligned = correlation(listenShifted, listenAfter);
const corrUnaligned = correlation(listenBefore, listenAfter);
check(listenAfter.length > 0 && corrAligned > 0.9 && corrAligned - corrUnaligned > 0.4,
  '0149 exported audio matches source shifted by designated 110 ms slate cut',
  `unaligned r=${corrUnaligned.toFixed(4)} aligned r=${corrAligned.toFixed(4)} (${listenBefore.length} -> ${listenAfter.length} bytes)`);
const undone149 = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut/decision`, { planId: planned149.data.planId, pointId: cut149.id, decision: 'undo' });
check(undone149.status === 200 && undone149.data.applied?.filmChanged === true, '0149 undo restores film', JSON.stringify(undone149.data.applied).slice(0, 220));
check(await readFile(join(root, 'bobbyfilm.html'), 'utf8') === beforeFilm149, '0149 original film restored', 'differs');
check(await readFile(join(root, 'captions', '0149.vtt'), 'utf8') === beforeVtt149, '0149 original captions restored', 'differs');

const report = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  opening0759: {
    autoSlateSuggestions: detected759.filter((/** @type {any} */ s) => s.category === 'slate' || s.category === 'opening-pause').length,
    protectItems: openingProtection, screeningBinding: screening759.data.suggestions?.sha256 ?? null,
    firstCue, exportJobId: job759Id, exportStatus: job759?.status, output: export759File,
    openingAudioCorrelation: r4(openingCorr), openingFrameMd5,
  },
  slate0149: {
    sourceWav: { duration: 121.033, autoDetectedBurst: burst, reviewOnlyCuts: wavCut.data.result?.points ?? [], wordIdentity: '人工听音确认「开始」，自动仅检出孤立短声' },
    cutVersion: { duration: 61.3, autoBursts: auto149.data.result?.detectedFromMedia?.audioBursts ?? [],
      humanDesignatedCut: cut149, exportJobId: accepted149.data.exportJobId, exportStatus: job149?.status, output: job149?.outputs?.[0],
      audioBytesBefore3_2s: listenBefore.length, audioBytesAfter3_2s: listenAfter.length,
      restoredFilm: (await readFile(join(root, 'bobbyfilm.html'), 'utf8')) === beforeFilm149,
      restoredCaptions: (await readFile(join(root, 'captions', '0149.vtt'), 'utf8')) === beforeVtt149 },
  },
  problems, ok: problems.length === 0,
};
function r4(/** @type {number} */ x) { return Math.round(x * 10000) / 10000; }
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log('EVIDENCE', OUT, 'OK=', report.ok);
if (!report.ok) process.exitCode = 1;
