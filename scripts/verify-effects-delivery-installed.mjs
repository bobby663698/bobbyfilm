// @ts-check
/**
 * Installed-app verification of Codex §5 clip-level effects and the automatic delivery-check -> review/rework loop.
 * Uses the running installed candidate's own HTTP API (CDP 9222 supplies the editor key); no mocked routes.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/effects-delivery-installed.json';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed candidate Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');

const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  for (let attempt = 0; attempt < 2; attempt++) {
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
};
const ffmpeg = (...args) => {
  const run = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: 120000 });
  if (run.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}: ${run.stderr?.trim().split(/\r?\n/).at(-1)}`);
};

const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((p) => p.name === '片段特效与交付检查');
if (!project) {
  const made = await api('/api/projects', { name: '片段特效与交付检查' });
  project = made.data.project ?? made.data;
}
const pid = project.id, root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x101010:s=160x90:d=2:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'dark.mp4'));
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xD0D0D0:s=160x90:d=2:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'bright.mp4'));

const filmPath = join(root, 'bobbyfilm.html');
const filmApi = `/api/plugins/film/projects/${encodeURIComponent(pid)}`;
await rm(filmPath, { force: true });
await api(`${filmApi}/film`, {});
const started = await api(`${filmApi}/edit`, {
  base: null,
  ops: [
    { op: 'insert', clip: { id: 'a', src: 'assets/dark.mp4', at: 0, time: [0, 1.5] }, track: { insert: 0 } },
    { op: 'insert', clip: { id: 'b', src: 'assets/bright.mp4', at: 1.5, time: [0, 1.5] }, track: { insert: 0 } },
  ],
});
check(started.status === 200 && typeof started.data?.rev === 'string', 'film built through serial edit path', JSON.stringify(started.data).slice(0, 250));
let rev = started.data?.rev ?? null;
const beforeBake = await readFile(filmPath, 'utf8');
const callFilm = async (path, body) => {
  const answer = await api(`${filmApi}${path}`, { ...body, base: body?.base === undefined ? rev : body.base });
  if (typeof answer.data?.rev === 'string') rev = answer.data.rev;
  return answer;
};

/* 1. Real clip-scoped FFmpeg bake on ONE clip. */
const fx = await callFilm('/clip-effects', { clipId: 'a', effects: { denoise: 3, deflicker: 5, motionBlur: true, shutter: 0.5, samples: 4 } });
check(fx.status === 200 && fx.data.ok, 'clip-effects HTTP', JSON.stringify(fx.data).slice(0, 300));
check(/hqdn3d=/.test(fx.data.filter ?? '') && /deflicker=/.test(fx.data.filter ?? '') && /tmix=frames=/.test(fx.data.filter ?? ''), 'real effect chain', String(fx.data.filter));
check(typeof fx.data.derivedRel === 'string' && existsSync(join(root, fx.data.derivedRel)), 'derived clip file exists', String(fx.data.derivedRel));
const afterFx = await readFile(filmPath, 'utf8');
check(afterFx.includes('id="a"') && afterFx.includes(fx.data.derivedRel ?? 'NO_DERIVED'), 'derived src persisted', 'film missing derived src');
check(afterFx.includes('assets/bright.mp4'), 'neighbour clip untouched', 'bright.mp4 src lost');
check(fx.data.undo?.text === beforeBake, 'undo snapshot holds exact film before bake', 'undo mismatch');

/* 2. Real export of the film containing the baked clip. */
const job = await api(`${filmApi}/exports`, { kind: 'video', codec: 'h264', fps: 30, audio: true, shortEdge: 360, hardware: true, label: '片段特效真实导出' });
check(job.status === 200 && job.data?.export?.id, 'real export queued', JSON.stringify(job.data).slice(0, 250));
const exportId = job.data?.export?.id;
let exported = null;
for (let i = 0; i < 90 && !exported; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const view = await api(`${filmApi}/exports?view=queue`);
  const found = (view.data?.exports ?? []).find((e) => e.id === exportId);
  if (found && ['done', 'failed', 'cancelled'].includes(found.status)) exported = found;
}
check(exported?.status === 'done' && existsSync(exported.outputs?.[0] ?? ''), 'real export finished', JSON.stringify(exported ?? {}).slice(0, 300));

/* 3. Delivery scan on the real export -> located findings -> review / 返修 / 复查. */
let review = null, delivery = null, marked = null, live = null;
if (exported?.status === 'done') {
  const startedReview = await api(`${filmApi}/reviews`, { outputId: exportId });
  const hash = startedReview.data?.report?.outputHash;
  check(typeof hash === 'string' && hash.length > 0, 'review report created for export', JSON.stringify(startedReview.data).slice(0, 250));
  if (hash) {
    delivery = await api(`${filmApi}/reviews/${encodeURIComponent(exportId)}/delivery`, { hash });
    check(delivery.status === 200 && delivery.data.ok !== false, 'delivery scan HTTP', JSON.stringify(delivery.data).slice(0, 300));
    check(Array.isArray(delivery.data?.report?.findings), 'delivery findings in review report', 'missing findings');
    const found = (delivery.data?.report?.findings ?? []).filter((f) => String(f.kind ?? '').startsWith('delivery-'));
    check(found.length >= 1 && found.every((f) => Array.isArray(f.rangeMs) && f.rangeMs.length === 2), 'located delivery findings', JSON.stringify(found.slice(0, 2)));
    if (found[0]) {
      const id = found[0].findingId;
      const fix = await api(`${filmApi}/reviews/${encodeURIComponent(exportId)}/findings/${encodeURIComponent(id)}`,
        { hash, status: 'to-fix', reviewer: 'workbuddy', note: '按交付检查返修' }, 'PATCH');
      check(fix.status === 200, 'mark finding to-fix (返修)', JSON.stringify(fix.data).slice(0, 250));
      marked = await api(`${filmApi}/reviews/${encodeURIComponent(exportId)}/findings/${encodeURIComponent(id)}`,
        { hash, status: 'watched', reviewer: 'workbuddy', note: '复查已看' }, 'PATCH');
      check(marked.status === 200, 'mark finding watched (复查)', JSON.stringify(marked.data).slice(0, 250));
    }
    review = await api(`${filmApi}/reviews?outputId=${encodeURIComponent(exportId)}&file=${encodeURIComponent(exported.outputs?.[0] ?? '')}`);
    live = review.data?.live;
    const flagged = (live?.findings ?? []).filter((f) => String(f.kind ?? '').startsWith('delivery-'));
    check(flagged.length >= 1 && flagged.some((f) => f.status === 'watched'), '返修/复查 status persisted', JSON.stringify(flagged.slice(0, 2)));
  }
}

/* 4. Disable effect -> original src and time restored exactly. */
const off = await callFilm('/clip-effects', { clipId: 'a', enabled: false });
check(off.status === 200 && off.data.ok, 'disable clip-effects HTTP', JSON.stringify(off.data).slice(0, 250));
const restored = await readFile(filmPath, 'utf8');
check(restored.includes('assets/dark.mp4') && !restored.includes('data-bobbyfilm-clip-effects'), 'original src restored', 'effect attrs still present');

const report = {
  at: new Date().toISOString(), ok: problems.length === 0, problems,
  clipEffects: { filter: fx.data.filter, applied: fx.data.applied, downgraded: fx.data.downgraded, opticalFlowClaimed: fx.data.opticalFlowClaimed, derivedRel: fx.data.derivedRel, filmDuration: fx.data.filmDuration },
  export: exported ? { id: exported.id, status: exported.status, output: exported.outputs?.[0] ?? null } : null,
  deliveryReview: delivery ? { added: delivery.data.added, findings: (delivery.data.scan?.findings ?? []).slice(0, 6), unrunChecks: delivery.data.scan?.unrunChecks } : null,
  reworkStatus: (live?.findings ?? []).filter((f) => String(f.kind ?? '').startsWith('delivery-')).map((f) => ({ kind: f.kind, status: f.status, rangeMs: f.rangeMs })),
  disabledRestored: restored.includes('assets/dark.mp4') && !restored.includes('data-bobbyfilm-clip-effects'),
};
await mkdir('F:/bobbyfilm-build-tmp/export-evidence', { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (problems.length) process.exitCode = 1;
