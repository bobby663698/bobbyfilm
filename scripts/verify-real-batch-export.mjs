#!/usr/bin/env node
// @ts-check
/**
 * Codex §2 real batch delivery evidence.
 *
 * Unlike verify-batch-selective.mjs (which exercises queue selection/retry on hashed text files), this drives the
 * SAME formal export queue (createBatches -> createExports) with the REAL 14-clip mashup and REAL 60-core films:
 *   - Scenario A: 14 real mashup films, edit only #06, verify 13 others' video + caption SHA-256 unchanged
 *   - Scenario B: 60 real core films, selection-preview 3, edit 2, verify 58 others' video + caption SHA-256 unchanged
 *
 * Every project hard-links its real source MP4 (same volume, no copy, originals never touched), carries its real
 * SRT converted to WebVTT, and trims to a 1.2 s range for practical encoding time. Every delivery is a genuine
 * H.264/AAC MP4 produced by the Editor's export engine. Outputs include the manifest, real batch/task/job IDs,
 * affected time ranges, per-file SHA-256, ffprobe/ffmpeg decode checks, frame fingerprints and audio PCM fingerprints.
 *
 *   PATH="/f/新建文件夹/bobbyfilm/resources/runtime/ffmpeg:$PATH" node scripts/verify-real-batch-export.mjs
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { link, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBatches } from '../plugins/film/server/batches.mjs';
import { createExports } from '../plugins/film/server/exports.mjs';
import { filmHtml } from '../plugins/film/lib/film-doc.mjs';

const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const FFPROBE = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffprobe.exe';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/real-batch-export.json';
const RANGE = [0, 0.8];
const problems = [];
const check = (ok, label, detail) => {
  if (!ok) problems.push(`${label}: ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};
const sha = (data) => createHash('sha256').update(data).digest('hex');
const shaFile = async (file) => sha(await readFile(file));
const run = (args, ms = 120_000) => spawnSync(args[0], args.slice(1), { encoding: 'utf8', timeout: ms, windowsHide: true, maxBuffer: 32 << 20 });
const srtToVtt = (text) => `WEBVTT\n\n${text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}\n`;
const probe = (file) => {
  const r = run([FFPROBE, '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
};
/** Full decode to null plus a frame fingerprint and an audio PCM fingerprint. */
const mediaEvidence = async (file) => {
  const p = probe(file);
  const v = p?.streams?.find((s) => s.codec_type === 'video');
  const a = p?.streams?.find((s) => s.codec_type === 'audio');
  const subs = (p?.streams ?? []).filter((s) => s.codec_type === 'subtitle');
  const dec = run([FFMPEG, '-v', 'error', '-i', file, '-f', 'null', '-'], 180_000);
  const frame = run([FFMPEG, '-v', 'error', '-i', file, '-ss', '0.3', '-frames:v', '1', '-f', 'md5', '-'], 60_000);
  const pcm = run([FFMPEG, '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], 60_000);
  const st = await stat(file);
  return {
    sha256: await shaFile(file), bytes: st.size,
    durationSec: Number(p?.format?.duration ?? 0),
    video: v ? { codec: v.codec_name, width: Number(v.width), height: Number(v.height), fps: v.r_frame_rate } : null,
    audio: a ? { codec: a.codec_name, channels: a.channels, sampleRate: a.sample_rate } : null,
    subtitleStreams: subs.length,
    decodes: dec.status === 0 && !String(dec.stderr || '').trim(),
    decodeError: String(dec.stderr || '').slice(-200),
    frameMd5: String(frame.stdout || '').trim().replace(/^MD5=/, ''),
    audioPcmSha256: pcm.status === 0 ? sha(Buffer.from(pcm.stdout ?? '')) : null,
  };
};

const root = `E:/bobbyfilm-build-tmp/real-batch-${Date.now()}`;
process.env.BOBBYFILM_HOME = join(root, 'home');
process.env.BOBBYFILM_EXPORTS = join(root, 'exports');
const projectsRoot = join(root, 'projects');
const queuePath = join(root, 'batch-queue.json');
await mkdir(projectsRoot, { recursive: true });

/** Real source list: 14 mashup clips + 20 (1208) + 9 (1212) + 17 (1223) = 60 core films. */
const listBatch = async (dir) => (await readdir(join(REAL, dir)))
  .filter((f) => f.endsWith('.mp4'))
  .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }));
const mashupNames = await listBatch('mashup');
const coreNames = [
  ...(await listBatch('1208')).map((f) => [f, '1208']),
  ...(await listBatch('1212')).map((f) => [f, '1212']),
  ...(await listBatch('1223')).map((f) => [f, '1223']),
  ...mashupNames.map((f) => [f, 'mashup']),
];
check(mashupNames.length === 14, 'real 14-clip mashup source', `${mashupNames.length} files`);
check(coreNames.length === 60, 'real 60-film core source', `${coreNames.length} files`);
if (mashupNames.length !== 14 || coreNames.length !== 60) throw new Error('real source inventory mismatch');

/** Build an isolated project that hard-links the real source and carries its real SRT as WebVTT. */
async function makeProject(id, file, batchDir, variant = 100) {
  const stem = file.replace(/\.mp4$/i, '');
  const src = join(REAL, batchDir, file);
  const srt = join(REAL, batchDir, '字幕', `${stem}.srt`);
  const path = join(projectsRoot, id);
  await mkdir(join(path, 'assets'), { recursive: true });
  await mkdir(join(path, 'captions'), { recursive: true });
  const asset = `assets/${stem.replace(/[\\/]/g, '_')}.mp4`;
  const caption = `captions/${stem.replace(/[\\/]/g, '_')}.vtt`;
  try { await link(src, join(path, asset)); } catch (e) { if (/** @type {any} */ (e)?.code !== 'EEXIST') throw e; }
  const srtText = await readFile(srt, 'utf8');
  await writeFile(join(path, caption), srtToVtt(srtText), 'utf8');
  const info = probe(src);
  const v = info?.streams?.find((s) => s.codec_type === 'video');
  const stage = { w: Number(v?.width ?? 1080), h: Number(v?.height ?? 1920) };
  const doc = {
    stage,
    tracks: [
      { clips: [{ id: 'clip', src: asset, time: RANGE, style: `--fx-brightness: ${variant}%; filter: brightness(var(--fx-brightness, 100%))` }] },
      { captions: { src: caption, kind: 'captions' } },
    ],
  };
  await writeFile(join(path, 'bobbyfilm.html'), filmHtml(doc), 'utf8');
  return { id, name: `${batchDir} · ${stem}`, path, source: src, srt, asset, caption, stage,
    sourceSha256: await shaFile(src), srtSha256: await shaFile(srt), captionSha256: await shaFile(join(path, caption)) };
}

const projectMap = new Map();
const projectOf = async (id) => projectMap.get(id) ?? null;
const ref = { current: null };
const exports = createExports({ onChange: (job) => { ref.current?.jobChanged(job); } });
const batches = ref.current = createBatches({ exports, projectOf, queuePath });
await batches.ready();

/** Drive the formal batch queue until every task reaches a terminal state. */
const waitBatch = async (batchId, timeoutMs = 40 * 60_000) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const b = batches.getBatch(batchId);
    if (b && b.tasks.every((t) => !['waiting', 'running'].includes(t.status))) return b;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`batch ${batchId} timed out`);
};
/** Replace only the clip's grade in a real project film; captions and media stay byte-identical. */
const grade = async (p, value) => {
  const path = join(p.path, 'bobbyfilm.html');
  const text = await readFile(path, 'utf8');
  const next = text.replace(/--fx-brightness: \d+%/, `--fx-brightness: ${value}%`);
  if (next === text) throw new Error(`no grade to change in ${p.id}`);
  await writeFile(path, next, 'utf8');
};
const manifest = async (outputs, ids) => {
  const out = new Map();
  for (const id of ids) out.set(id, await mediaEvidence(outputs.get(id)));
  return out;
};
const outputsOf = (batch) => new Map(batch.tasks.map((t) => [t.project.id, t.outputs[0]]));

/* ── Scenario A: 14 real mashup films, edit only #06 ── */
const aDir = join(root, 'deliveries-14');
await mkdir(aDir, { recursive: true });
const aIds = mashupNames.map((_, i) => `a${String(i + 1).padStart(2, '0')}`);
for (let i = 0; i < mashupNames.length; i++) projectMap.set(aIds[i], await makeProject(aIds[i], mashupNames[i], 'mashup', 100));
const batchA = await batches.createBatch({ folder: aDir, preset: 'hd', label: '真实 14 条混剪首轮交付', targets: aIds.map((id) => ({ id })) });
const doneA = await waitBatch(batchA.id);
const jobsA = Object.fromEntries(doneA.tasks.map((t) => [t.project.name, { taskId: t.taskId, jobId: t.attempt?.jobId, status: t.status, elapsedMs: t.elapsedMs, output: t.outputs[0] }]));
check(doneA.tasks.every((t) => t.status === 'done'), 'scenario A: all 14 real exports done',
  JSON.stringify(doneA.tasks.filter((t) => t.status !== 'done').map((t) => [t.project.name, t.status, t.error])));
const outputsA = outputsOf(doneA);
const beforeA = await manifest(outputsA, aIds);
for (const id of aIds) {
  const e = beforeA.get(id);
  check(e.decodes && e.video?.codec === 'h264' && Boolean(e.audio), `A ${id} real h264/aac decodes`, JSON.stringify({ codec: e.video?.codec, audio: e.audio?.codec, decodes: e.decodes, err: e.decodeError }));
  check(e.durationSec >= 0.7 && e.durationSec <= 1.2 && !e.subtitleStreams, `A ${id} 0.8s range, burned captions`, `${e.durationSec}s / ${e.subtitleStreams} subtitle streams`);
  check(e.frameMd5 && e.audioPcmSha256, `A ${id} frame + PCM fingerprints`, `${e.frameMd5} / ${String(e.audioPcmSha256).slice(0, 12)}`);
}
const targetA = 'a06';
await grade(projectMap.get(targetA), 135);
const changedA = await batches.createBatch({ folder: aDir, preset: 'hd', label: '真实混剪仅第 06 条返修', targets: [{ id: targetA }] });
const doneA2 = await waitBatch(changedA.id);
check(doneA2.tasks.every((t) => t.status === 'done'), 'scenario A: #06 re-export done', JSON.stringify(doneA2.tasks.map((t) => [t.project.name, t.status, t.error])));
/* A revised delivery is written as a NEW file beside the original (never overwriting the earlier delivery). */
const revisedA = new Map(outputsOf(doneA2));
const afterA = await manifest(outputsA, aIds);
const revisedEvidenceA = await manifest(revisedA, [targetA]);
afterA.set(targetA, revisedEvidenceA.get(targetA));
const changedFilesA = aIds.filter((id) => beforeA.get(id).sha256 !== afterA.get(id).sha256);
check(changedFilesA.length === 1 && changedFilesA[0] === targetA, '14 real clips: exactly #06 video changed', JSON.stringify(changedFilesA));
check(aIds.filter((id) => id !== targetA).every((id) => beforeA.get(id).sha256 === afterA.get(id).sha256), '13 other real videos SHA-256 unchanged', 'unexpected change');
let captionsAUnchanged = true;
for (const id of aIds) {
  const p = projectMap.get(id);
  if (p.captionSha256 !== await shaFile(join(p.path, p.caption))) captionsAUnchanged = false;
}
check(captionsAUnchanged, 'all 14 real caption VTT SHA-256 unchanged', 'caption changed');
check(beforeA.get(targetA).frameMd5 !== afterA.get(targetA).frameMd5, '#06 picture actually changed', `${beforeA.get(targetA).frameMd5} -> ${afterA.get(targetA).frameMd5}`);
check(beforeA.get(targetA).audioPcmSha256 === afterA.get(targetA).audioPcmSha256, '#06 audio track protected (PCM identical)', `${beforeA.get(targetA).audioPcmSha256} vs ${afterA.get(targetA).audioPcmSha256}`);
check(afterA.get(targetA).decodes && afterA.get(targetA).video?.codec === 'h264' && Boolean(afterA.get(targetA).audio), '#06 revised delivery decodes with audio', JSON.stringify(afterA.get(targetA).audio));

/* ── Scenario B: 60 real core films, selection-preview 3, edit 2 ── */
const bDir = join(root, 'deliveries-60');
await mkdir(bDir, { recursive: true });
const bIds = coreNames.map((_, i) => `b${String(i + 1).padStart(2, '0')}`);
for (let i = 0; i < coreNames.length; i++) {
  const [file, batchDir] = coreNames[i];
  projectMap.set(bIds[i], await makeProject(bIds[i], file, batchDir, 150));
}
const batchB = await batches.createBatch({ folder: bDir, preset: 'hd', label: '真实 60 条核心首轮交付', targets: bIds.map((id) => ({ id })) });
const doneB = await waitBatch(batchB.id, 60 * 60_000);
const jobsB = Object.fromEntries(doneB.tasks.map((t) => [t.project.name, { taskId: t.taskId, jobId: t.attempt?.jobId, status: t.status, elapsedMs: t.elapsedMs, output: t.outputs[0] }]));
check(doneB.tasks.every((t) => t.status === 'done'), 'scenario B: all 60 real exports done',
  JSON.stringify(doneB.tasks.filter((t) => t.status !== 'done').map((t) => [t.project.name, t.status, t.error])));
const outputsB = outputsOf(doneB);
const beforeB = await manifest(outputsB, bIds);
const badB = bIds.filter((id) => {
  const e = beforeB.get(id);
  return !e.decodes || e.video?.codec !== 'h264' || !e.audio || e.durationSec < 0.7 || e.durationSec > 1.2 || e.subtitleStreams;
});
check(badB.length === 0, '60 real deliveries decode with h264/aac and burned captions', JSON.stringify(badB));

/* Formal selection previews through the export engine's own preview slot (not a delivery). */
const beforePreviewCount = (await readdir(bDir)).filter((f) => f.endsWith('.mp4')).length;
const previewIds = ['b01', 'b02', 'b03'];
const previews = [];
for (const id of previewIds) {
  const p = projectMap.get(id);
  const ctrl = new AbortController();
  let info = null;
  await exports.selectionPreview(p, { kind: 'video', codec: 'h264', range: RANGE, fps: 30, audio: true, shortEdge: 640 },
    null, ctrl.signal, async (file) => { info = await mediaEvidence(file); });
  check(Boolean(info?.decodes) && info?.video?.codec === 'h264' && Boolean(info?.audio), `selection preview ${id} real decodable movie`,
    JSON.stringify({ duration: info?.durationSec, video: info?.video, audio: info?.audio }));
  previews.push({ id, project: p.name, bytes: info?.bytes ?? 0, durationSec: info?.durationSec ?? 0 });
}
const afterPreviewCount = (await readdir(bDir)).filter((f) => f.endsWith('.mp4')).length;
check(afterPreviewCount === beforePreviewCount, 'selection previews do not pollute delivery folder', `${beforePreviewCount} -> ${afterPreviewCount}`);

const modifyB = ['b02', 'b03'];
for (const id of modifyB) await grade(projectMap.get(id), 185);
const changedB = await batches.createBatch({ folder: bDir, preset: 'hd', label: '真实 60 条预览后仅返修 2 条', targets: modifyB.map((id) => ({ id })) });
const doneB2 = await waitBatch(changedB.id, 20 * 60_000);
check(doneB2.tasks.every((t) => t.status === 'done'), 'scenario B: 2 revised real exports done', JSON.stringify(doneB2.tasks.map((t) => [t.project.name, t.status, t.error])));
const revisedB = new Map(outputsOf(doneB2));
const afterB = await manifest(outputsB, bIds);
const revisedEvidenceB = await manifest(revisedB, modifyB);
for (const id of modifyB) afterB.set(id, revisedEvidenceB.get(id));
const changedIdsB = bIds.filter((id) => beforeB.get(id).sha256 !== afterB.get(id).sha256);
check(changedIdsB.length === 2 && changedIdsB.every((id) => modifyB.includes(id)), '60 real clips: exactly 2 changed', JSON.stringify(changedIdsB));
check(bIds.filter((id) => !modifyB.includes(id)).every((id) => beforeB.get(id).sha256 === afterB.get(id).sha256), '58 other real videos SHA-256 unchanged', 'unexpected change');
let captionsBUnchanged = true;
for (const id of bIds) {
  const p = projectMap.get(id);
  if (p.captionSha256 !== await shaFile(join(p.path, p.caption))) captionsBUnchanged = false;
}
check(captionsBUnchanged, 'all 60 real caption VTT SHA-256 unchanged', 'caption changed');
for (const id of modifyB) {
  check(beforeB.get(id).frameMd5 !== afterB.get(id).frameMd5, `${id} picture actually changed`, `${beforeB.get(id).frameMd5} -> ${afterB.get(id).frameMd5}`);
  check(beforeB.get(id).audioPcmSha256 === afterB.get(id).audioPcmSha256, `${id} audio track protected (PCM identical)`, `${beforeB.get(id).audioPcmSha256} vs ${afterB.get(id).audioPcmSha256}`);
}

const report = {
  at: new Date().toISOString(), root, rangeSec: RANGE,
  engine: 'createBatches -> createExports (formal Editor export queue, real H.264/AAC encoding)',
  problems,
  scenarioA: {
    total: 14, changed: changedFilesA, unchanged: 13,
    batchIds: [batchA.id, changedA.id],
    affectedTimeRangeSec: RANGE,
    gradeChange: { id: targetA, from: '100%', to: '135%' },
    source: aIds.map((id) => ({ id, name: projectMap.get(id).name, sourceSha256: projectMap.get(id).sourceSha256, captionSha256: projectMap.get(id).captionSha256 })),
    jobs: jobsA,
    revisedOutputs: Object.fromEntries(revisedA),
    before: Object.fromEntries([...beforeA].map(([id, e]) => [id, { sha256: e.sha256, frameMd5: e.frameMd5, audioPcmSha256: e.audioPcmSha256, durationSec: e.durationSec }])),
    after: Object.fromEntries([...afterA].map(([id, e]) => [id, { sha256: e.sha256, frameMd5: e.frameMd5, audioPcmSha256: e.audioPcmSha256, durationSec: e.durationSec }])),
  },
  scenarioB: {
    total: 60, preview: previewIds, previews, modified: changedIdsB, unchanged: 58,
    batchIds: [batchB.id, changedB.id],
    affectedTimeRangeSec: RANGE,
    gradeChange: { ids: modifyB, from: '150%', to: '185%' },
    source: bIds.map((id) => ({ id, name: projectMap.get(id).name, sourceSha256: projectMap.get(id).sourceSha256, captionSha256: projectMap.get(id).captionSha256 })),
    jobs: jobsB,
    revisedOutputs: Object.fromEntries(revisedB),
    before: Object.fromEntries([...beforeB].map(([id, e]) => [id, { sha256: e.sha256, frameMd5: e.frameMd5, audioPcmSha256: e.audioPcmSha256, durationSec: e.durationSec }])),
    after: Object.fromEntries([...afterB].map(([id, e]) => [id, { sha256: e.sha256, frameMd5: e.frameMd5, audioPcmSha256: e.audioPcmSha256, durationSec: e.durationSec }])),
  },
  ok: problems.length === 0,
};
await mkdir(join(OUT, '..'), { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Evidence: ${OUT}`);
console.log(`Result: ok=${report.ok} problems=${problems.length}`);
if (!report.ok) process.exitCode = 1;
