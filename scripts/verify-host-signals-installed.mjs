// @ts-check
/**
 * Installed-app real verification of Codex §5 host caption proofreading, picture/audio measurements
 * and pre-delivery program checks. All calls go through the installed Editor's HTTP API on real 0759 media.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/host-signals-installed.json';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches/1223';
const VIDEO = '05_0759_Lady Dior_名字的来历.mp4';
const SRT = '字幕/05_0759_Lady Dior_名字的来历.srt';
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed Editor page not found on CDP 9222');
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
let project = projects.find((p) => p.name === 'P0 主播真实信号');
if (!project) {
  const made = await api('/api/projects', { name: 'P0 主播真实信号' });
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
const beforeVtt = await readFile(join(root, 'captions', '0759.vtt'), 'utf8');

const stage = async (name, input) => {
  const r = await api(`/api/projects/${encodeURIComponent(pid)}/host-autocut`, { stage: name, input });
  check(r.status === 200 && r.data?.ok === true, `stage ${name}`, `${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data?.result ?? {};
};

/* Caption proofreading: no independent script -> must never mark cues ok (no self-comparison). */
const noScript = await stage('caption-proofread', { captionPath: 'captions/0759.vtt' });
check(noScript.independent === false, 'no independent script', JSON.stringify(noScript.provenance));
check(noScript.provenance === 'no-independent-script', 'provenance', String(noScript.provenance));
check((noScript.cues ?? []).every((c) => c.status !== 'ok'), 'no false pass', JSON.stringify(noScript.cues?.slice(0, 2)));
check(noScript.originalCaptionFileUntouched === true, 'caption untouched', 'false');

/* Independent script with one extra sentence and one amount mismatch. */
const script = 'There is no doubt this is one of the most iconic bag from Christian Dior, right? '
  + 'Lady Dior, named after our Princess Diana. Super gorgeous bag. So iconic. '
  + 'This independent line is intentionally absent from the captions for listening review.';
await writeFile(join(root, 'script.txt'), `${script}\n`, 'utf8');
const proof = await stage('caption-proofread', { captionPath: 'captions/0759.vtt', txtPath: 'script.txt' });
check(proof.independent === true, 'independent script', JSON.stringify(proof.provenance));
check((proof.cues ?? []).length >= 5, 'real VTT cues', String(proof.cues?.length));
check((proof.missingSentences ?? []).length >= 1, 'missing sentence from independent script', JSON.stringify(proof.missingSentences));
check(await readFile(join(root, 'captions', '0759.vtt'), 'utf8') === beforeVtt, 'caption file bytes unchanged', 'changed');

/* Real picture measurement on 0759. */
const pic = await stage('picture-measure', { file: 'assets/0759.mp4' });
check(pic.ok === true && pic.frames > 0, 'real picture frames', JSON.stringify(pic.mean));
check(pic.lookSuggestion?.adjust && Number.isFinite(pic.lookSuggestion.adjust.exposure), 'look suggestion', JSON.stringify(pic.lookSuggestion?.adjust));
check(pic.writtenToFilm === false, 'picture measurement read-only', 'written');

/* Real audio measurement on 0759. */
const aud = await stage('audio-measure', { file: 'assets/0759.mp4' });
check(aud.ok === true && (aud.speechSpans ?? []).length >= 1, 'real speech spans', JSON.stringify(aud.speechSpans?.slice(0, 2)));
check((aud.audioSuggestion?.music?.duckingKeys ?? []).length >= 2, 'ducking keys from real speech', JSON.stringify(aud.audioSuggestion?.music?.duckingKeys));
check(aud.unrunChecks?.includes('subjective-listen'), 'subjective listen unrun', JSON.stringify(aud.unrunChecks));
check(aud.writtenToFilm === false, 'audio measurement read-only', 'written');

/* Pre-delivery program scan with real media + real VTT. */
const delivery = await stage('delivery-scan', { file: 'assets/0759.mp4', captionPath: 'captions/0759.vtt' });
check(delivery.ok === true, 'delivery scan', 'not ok');
check(delivery.unrunChecks?.includes('连续观看') && delivery.unrunChecks?.includes('主观听音'), 'subjective checks pending', JSON.stringify(delivery.unrunChecks));
check((delivery.findings ?? []).every((f) => Number.isFinite(f.startMs) && (f.evidence === 'program' || f.evidence === 'frame-sample')), 'timecoded program findings', JSON.stringify(delivery.findings?.slice(0, 2)));

/* Real mask tracking on 0759 pixels. */
const mask = await stage('mask-track', {
  file: 'assets/0759.mp4', fps: 4, searchRadius: 12,
  path: [{ x: 0.35, y: 0.2 }, { x: 0.65, y: 0.2 }, { x: 0.65, y: 0.55 }, { x: 0.35, y: 0.55 }],
});
check(mask.ok === true && mask.frames >= 4, 'mask track frames', JSON.stringify(mask));
check((mask.keyframes ?? []).length >= 2, 'mask keyframes', String(mask.keyframes?.length));
check(mask.semanticSegmentation === false && mask.exportExpression?.exportReady === false, 'mask honest boundary', 'claimed more than measured');

/* Real scene/beat detection with editable cut preview (no project overwrite). */
const filmHtml = '<!doctype html><html><body><section>\n'
  + '  <video id="v1" src="assets/0759.mp4#t=0,14" at="0"></video>\n'
  + '</section><track kind="captions" src="captions/0759.vtt"></body></html>\n';
await writeFile(join(root, 'bobbyfilm.html'), filmHtml, 'utf8');
const cuts = await stage('analysis-cut', { file: 'assets/0759.mp4', mode: 'scenes' });
check(cuts.ok === true && Array.isArray(cuts.detected?.cuts), 'scene detection', JSON.stringify(cuts.detected));
const manualCuts = await stage('analysis-cut', { cuts: [3, 7] });
check(manualCuts.ok === true && manualCuts.manualAdjusted === true && manualCuts.segments?.length === 3, 'manual cut preview', JSON.stringify(manualCuts.segments));
check(await readFile(join(root, 'bobbyfilm.html'), 'utf8') === filmHtml, 'preview did not write film', 'changed');

const report = {
  ok: problems.length === 0, problems, pid, root,
  maskTrack: { frames: mask.frames, keyframes: mask.keyframes?.length, summary: mask.summary },
  analysisCut: { detected: cuts.detected?.cuts?.length, manualSegments: manualCuts.segments?.length },
  captionProofread: { cueCount: proof.cues?.length, pending: proof.pending, missingSentences: proof.missingSentences, provenance: proof.provenance, noScriptProvenance: noScript.provenance },
  picture: { frames: pic.frames, duration: pic.duration, mean: pic.mean, issues: pic.issues, adjust: pic.lookSuggestion?.adjust },
  audio: { duration: aud.duration, rmsDb: aud.rmsDb, highRatioDb: aud.highRatioDb, speechSpans: aud.speechSpans?.length, silentTail: aud.silentTail, issues: aud.issues },
  delivery: { findings: delivery.findings?.length, pending: delivery.pending, unrunChecks: delivery.unrunChecks },
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (problems.length) process.exitCode = 1;
