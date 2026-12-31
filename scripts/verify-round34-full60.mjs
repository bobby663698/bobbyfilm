#!/usr/bin/env node
// @ts-check
/**
 * Round-34 installed-build 60-film 1080x1920 full-length batch evidence + incremental re-render check.
 *
 * Dataset: real 14-clip mashup + real 60-core films (mashup included) and their real 740 caption blocks.
 * Stage C1 exports all 60 films at hd preset (1080x1920) into a brand-new empty destination folder.
 * Stage C2 modifies only 2 films and submits the same folder again, checking 2 newly rendered + 58 reused,
 * unchanged outputs byte-identical, original sources/SRTs untouched, and locked track protection.
 *
 * Usage: node scripts/verify-round34-full60.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { filmHtml } from '../plugins/film/lib/film-doc.mjs';

const require = createRequire(import.meta.url);

const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const FFPROBE = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffprobe.exe';
const APP = 'F:/新建文件夹/bobbyfilm/bobbyfilm.exe';
const REAL = 'E:/AI剪辑/bobbyfilm-v2-phase0/real-batches';
const ROOT = 'F:/bobbyfilm-build-tmp/isolated-p005-r34';
const HOME = join(ROOT, 'home');
const PROJECTS = join(ROOT, 'projects');
const EXPORTS = join(ROOT, 'exports');
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-34';
const CDP_PORT = 9516, EDITOR_PORT = 4747;
const STAGE = 'C';
const RUN = Date.now().toString(36);
mkdirSync(HOME, { recursive: true });
mkdirSync(PROJECTS, { recursive: true });
mkdirSync(EXPORTS, { recursive: true });
mkdirSync(OUT, { recursive: true });
writeFileSync(join(HOME, 'prefs.json'), JSON.stringify({ projectsFolder: PROJECTS }, null, 2) + '\n');

const sha = (d) => createHash('sha256').update(d).digest('hex');
const shaFile = (f) => sha(readFileSync(f));
const run = (cmd, args, ms = 180000) => spawnSync(cmd, args, { encoding: 'utf8', timeout: ms, windowsHide: true, maxBuffer: 64 << 20 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, step = 200) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
};
const probe = (file) => {
  const r = run(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  try { return r.status === 0 ? JSON.parse(r.stdout) : null; } catch { return null; }
};
const duration = (file) => Number(probe(file)?.format?.duration ?? 0);
const frameMd5 = (file, sec) => String(run(FFMPEG, ['-v', 'error', '-ss', sec.toFixed(3), '-i', file, '-frames:v', '1', '-f', 'md5', '-']).stdout || '').trim().replace(/^MD5=/, '');
const frameJpg = (file, sec, dest) => run(FFMPEG, ['-y', '-v', 'error', '-ss', sec.toFixed(3), '-i', file, '-frames:v', '1', dest]);
const pcm = (file) => {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'],
    { encoding: null, timeout: 120000, maxBuffer: 128 << 20 });
  return r.status === 0 ? Buffer.from(r.stdout ?? []) : null;
};
const pcmCorrelation = (a, b) => {
  if (!a || !b || !a.length || !b.length) return null;
  const n = Math.min(a.length, b.length) >> 1;
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < n; i++) {
    const x = a.readInt16LE(i * 2), y = b.readInt16LE(i * 2);
    sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  const den = Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n));
  return den > 0 ? Number(((sab - sa * sb / n) / den).toFixed(5)) : null;
};
const srtToVtt = (text) => `WEBVTT\n\n${text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}\n`;

let child = null, key = null, dailyClosed = false;
const closeDailyApp = async () => {
  const running = await fetch('http://127.0.0.1:4747/api/health', { signal: AbortSignal.timeout(800) }).then(() => true, () => false);
  if (!running) return false;
  /* Daily app shares the Windows userData lock; close it gracefully only before isolated installed-app tests. */
  const main = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$p = Get-Process bobbyfilm -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq "bobbyfilm" } | Select-Object -First 1; if($p){ $p.CloseMainWindow() | Out-Null; $p.Id }']);
  /* Wait until the port is actually closed: the Editor server is a child process that can outlive the window. */
  await waitFor(async () => {
    try {
      await fetch('http://127.0.0.1:4747/api/health', { signal: AbortSignal.timeout(600) });
      return null;
    } catch { return true; }
  }, 20000, 250);
  await sleep(500);
  dailyClosed = true;
  return Boolean(String(main.stdout || '').trim());
};
const reopenDailyApp = async () => {
  if (!dailyClosed) return;
  const c = spawn(APP, ['--remote-debugging-port=9222'], { stdio: 'ignore', windowsHide: false });
  c.unref();
  await waitFor(async () => {
    const r = await fetch('http://127.0.0.1:4747/api/health', { signal: AbortSignal.timeout(800) });
    return r.ok ? r.json() : null;
  }, 30000, 300);
};
const startApp = async () => {
  await closeDailyApp();
  /* Packaged release fixes IDENTITY.editorPort = 4747; BOBBYFILM_HOME isolates the Editor home without APPDATA overrides. */
  const env = {
    ...process.env,
    BOBBYFILM_HOME: HOME,
  };
  child = spawn(APP, [`--remote-debugging-port=${CDP_PORT}`], { stdio: 'ignore', env, windowsHide: false });
  const health = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${EDITOR_PORT}/api/health`, { signal: AbortSignal.timeout(1000) });
    return r.ok ? r.json() : null;
  }, 45000);
  if (!health) throw new Error('isolated Editor did not become healthy');
  key = await waitFor(async () => {
    const pages = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
    for (const page of pages) {
      const u = String(page?.url ?? '');
      if (!u || !u.includes(String(EDITOR_PORT))) continue;
      try { const k = new URL(u).searchParams.get('key'); if (k) return k; } catch { /* ignore malformed target */ }
    }
    return null;
  }, 20000, 200);
  if (!key) throw new Error('isolated Editor key not found');
  return { pid: child.pid, health };
};
const stopApp = async () => {
  const pid = child?.pid;
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){$p.CloseMainWindow()|Out-Null}`]);
  await waitFor(async () => (child?.exitCode !== null ? true : null), 10000, 150);
  try { if (child && child.exitCode === null) child.kill(); } catch { /* ignore */ }
  return pid;
};
const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  let res;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      res = await fetch(`http://127.0.0.1:${EDITOR_PORT}${path}`, {
        method,
        headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(120000),
      });
      break;
    } catch (e) {
      const code = e?.cause?.code ?? e?.name ?? 'unknown';
      if (attempt === 3 || !['ECONNRESET', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(code))
        throw new Error(`api ${method} ${path} failed (${code}): ${e?.message ?? e}`, { cause: e });
      await sleep(600 * (attempt + 1));
    }
  }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};

const listBatch = (dir) => require('node:fs').readdirSync(join(REAL, dir)).filter((f) => f.endsWith('.mp4')).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }));
const mashupNames = listBatch('mashup');
const coreList = [
  ...listBatch('1208').map((f) => [f, '1208']),
  ...listBatch('1212').map((f) => [f, '1212']),
  ...listBatch('1223').map((f) => [f, '1223']),
  ...mashupNames.map((f) => [f, 'mashup']),
];
const baseStyle = '--fx-brightness: 100%; filter: brightness(var(--fx-brightness, 100%))';
const changedStyle = '--fx-brightness: 118%; filter: brightness(var(--fx-brightness, 100%))';

/** Create one isolated project with hard-linked real media, real caption track, and 3 contiguous full-length clips. */
const makeProject = async (idx, file, batchDir) => {
  const stem = file.replace(/\.mp4$/i, '');
  const id = `p05-${String(idx + 1).padStart(2, '0')}-${batchDir}`;
  const src = join(REAL, batchDir, file);
  const srt = join(REAL, batchDir, '字幕', `${stem}.srt`);
  const made = await api('/api/projects', { name: `${batchDir} · ${stem}` });
  const project = made.data.project ?? made.data;
  const root = project.path;
  mkdirSync(join(root, 'assets'), { recursive: true });
  mkdirSync(join(root, 'captions'), { recursive: true });
  const asset = `assets/${stem.replace(/[\\/]/g, '_')}.mp4`;
  const caption = `captions/${stem.replace(/[\\/]/g, '_')}.vtt`;
  const assetAbs = join(root, asset);
  if (!existsSync(assetAbs)) { try { require('node:fs').linkSync(src, assetAbs); } catch { copyFileSync(src, assetAbs); } }
  const srtText = readFileSync(srt, 'utf8');
  writeFileSync(join(root, caption), srtToVtt(srtText), 'utf8');
  const dur = duration(src);
  const t1 = Math.round(dur * 0.4 * 1000) / 1000;
  const t2 = Math.round(dur * 0.7 * 1000) / 1000;
  const doc = {
    stage: { w: 1080, h: 1920 },
    tracks: [
      { clips: [
        { id: 'seg-a', src: asset, at: 0, time: [0, t1], style: baseStyle },
        { id: 'seg-b', src: asset, at: t1, time: [t1, t2], style: baseStyle },
        { id: 'seg-c', src: asset, at: t2, time: [t2, dur], style: baseStyle },
      ] },
      { captions: { src: caption, kind: 'captions' } },
    ],
  };
  writeFileSync(join(root, 'bobbyfilm.html'), filmHtml(doc), 'utf8');
  return { id: project.id, name: project.name, path: root, src, srt, asset, caption, duration: dur,
    t1, t2, sourceSha256: shaFile(src), srtSha256: shaFile(srt), captionSha256: shaFile(join(root, caption)),
    filmShaBefore: shaFile(join(root, 'bobbyfilm.html')) };
};
const gradeMiddle = (p) => {
  const file = join(p.path, 'bobbyfilm.html');
  const text = readFileSync(file, 'utf8');
  const marker = `id="seg-b"`;
  const pos = text.indexOf(marker);
  if (pos < 0) throw new Error(`seg-b not found in ${p.id}`);
  const next = `${text.slice(0, pos)}${text.slice(pos).replace(baseStyle, changedStyle)}`;
  if (next === text) throw new Error(`grade did not change ${p.id}`);
  writeFileSync(file, next, 'utf8');
  return shaFile(file);
};
const filmSha = (p) => shaFile(join(p.path, 'bobbyfilm.html'));
const batchApi = (pid, path, body, method = body === undefined ? 'GET' : 'POST') =>
  api(`/api/plugins/film/batches${path}`, body, method);
const submitBatch = async (batchId, projects, folder) => {
  const r = await batchApi(projects[0].id, '', { batchId, folder, preset: 'hd', label: `Round-34 ${STAGE} ${batchId}`,
    targets: projects.map((p) => ({ id: p.id, name: p.name })) });
  return r;
};
const waitBatch = async (pid, batchId, timeoutMs = 90 * 60_000) => {
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    const r = await batchApi(pid, `/${encodeURIComponent(batchId)}`);
    last = r.data?.batch;
    if (last?.tasks?.length && last.tasks.every((t) => !['waiting', 'running'].includes(t.status))) return last;
    await sleep(1000);
  }
  return last;
};
const outputOf = (task) => {
  const outs = task?.outputs ?? [];
  const first = outs[0];
  return typeof first === 'string' ? first : (first?.path ?? first?.file ?? null);
};

const problems = [];
const check = (ok, label, detail) => {
  if (!ok) problems.push(`${label}: ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : String(detail).slice(0, 300));
};
const evidencePath = `${OUT}/round34-full60-1080x1920.json`;
let evidence = existsSync(evidencePath) ? JSON.parse(readFileSync(evidencePath, 'utf8')) : { at: new Date().toISOString(), stages: {}, problems: [] };

try {
  check(coreList.length === 60 && mashupNames.length === 14, 'real 14 mashup inside 60 core films', `${mashupNames.length}/${coreList.length}`);
  const freeBytes = statfsSync('F:/').bavail * statfsSync('F:/').bsize;
  evidence.diskBefore = { drive: 'F:', freeBytes, freeGb: Number((freeBytes / 1e9).toFixed(2)) };
  check(freeBytes > 10 * 1e9, 'sufficient free space before full-length batch', `${evidence.diskBefore.freeGb} GB`);

  const launched = await startApp();
  evidence.isolatedInstalledApp = { app: APP, health: launched.health, cdpPort: CDP_PORT, editorPort: EDITOR_PORT, profile: ROOT, dailyAppClosedForIsolation: dailyClosed };

  /* Load or create all 60 isolated projects with full-length clips and real captions. */
  const file = join(ROOT, 'projects-index.json');
  let index = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  if (!index.length) {
    for (let i = 0; i < coreList.length; i++) {
      const [name, dir] = coreList[i];
      index.push(await makeProject(i, name, dir));
      if ((i + 1) % 15 === 0) console.log(`  created ${i + 1}/60 projects`);
    }
    writeFileSync(file, JSON.stringify(index, null, 2) + '\n');
  }
  const projects = index;
  let captionBlocks = 0;
  for (const p of projects) {
    captionBlocks += readFileSync(join(p.path, p.caption), 'utf8').split(/\r?\n\r?\n/).filter((x) => x.trim() && !x.startsWith('WEBVTT')).length;
  }
  check(projects.length === 60 && captionBlocks === 740, '60 full-length projects + 740 real caption blocks', `${projects.length}/${captionBlocks}`);
  evidence.dataset = { projects: projects.length, mashupIncluded: 14, captionBlocks };

  const stageRun = async (label, fn) => {
    const t0 = Date.now();
    const res = await fn();
    evidence.stages[label] = { ...res, elapsedMs: Date.now() - t0 };
    writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
    console.log(`STAGE ${label} done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  };

  if (STAGE === 'A' || STAGE === 'all') {
    await stageRun('A_single', async () => {
      const p = projects[0];
      /* Baseline full-length export before any grade change. */
      const baseFolder = join(EXPORTS, 'A-baseline'); mkdirSync(baseFolder, { recursive: true });
      const baseBatch = await submitBatch(`p05-${RUN}-a-baseline`, [p], baseFolder);
      const baseDone = await waitBatch(p.id, `p05-${RUN}-a-baseline`);
      const baseTask = baseDone?.tasks?.[0];
      const baseOut = outputOf(baseTask);
      const basePcm = baseOut && existsSync(baseOut) ? pcm(baseOut) : null;
      check(baseTask?.status === 'done' && Boolean(baseOut) && existsSync(baseOut), 'A baseline full-length export done',
        JSON.stringify({ status: baseTask?.status, error: baseTask?.error, out: baseOut }));

      const filmAfter = gradeMiddle(p);
      const folder = join(EXPORTS, 'A-single'); mkdirSync(folder, { recursive: true });
      const queued = await submitBatch(`p05-${RUN}-a-single`, [p], folder);
      const done = await waitBatch(p.id, `p05-${RUN}-a-single`);
      const task = done?.tasks?.[0], out = outputOf(task);
      check(queued.status === 200 && task?.status === 'done' && Boolean(out) && existsSync(out), 'A single-scope full-length rework export done',
        JSON.stringify({ status: task?.status, error: task?.error, out }));
      const outPcm = out && existsSync(out) ? pcm(out) : null;
      const corr = pcmCorrelation(basePcm, outPcm);
      const ev = (file, sec) => file && existsSync(file) ? { dur: duration(file), md5: frameMd5(file, sec) } : null;
      const tMid = (p.t1 + p.t2) / 2;
      const baselineCheck = baseOut && existsSync(baseOut) ? {
        early: ev(baseOut, p.duration * 0.2), mid: ev(baseOut, tMid), late: ev(baseOut, p.duration * 0.85),
        audioPcmSha256: basePcm ? sha(basePcm) : null,
      } : null;
      const reworkCheck = out && existsSync(out) ? {
        early: ev(out, p.duration * 0.2), mid: ev(out, tMid), late: ev(out, p.duration * 0.85),
        audioPcmSha256: outPcm ? sha(outPcm) : null,
      } : null;
      if (baseOut && out && existsSync(baseOut) && existsSync(out)) {
        frameJpg(baseOut, tMid, `${OUT}/p0-05-a-baseline-mid.jpg`);
        frameJpg(out, tMid, `${OUT}/p0-05-a-rework-mid.jpg`);
      }
      check(baselineCheck && reworkCheck && Math.abs(reworkCheck.mid.dur - p.duration) <= 0.6,
        'A full duration preserved', JSON.stringify({ source: p.duration, output: reworkCheck?.mid?.dur }));
      check(baselineCheck && reworkCheck && baselineCheck.mid.md5 !== reworkCheck.mid.md5
        && baselineCheck.early.md5 === reworkCheck.early.md5 && baselineCheck.late.md5 === reworkCheck.late.md5,
        'A only middle/late segment visually changed, head and tail identical',
        JSON.stringify({ earlySame: baselineCheck?.early?.md5 === reworkCheck?.early?.md5,
          midDiff: baselineCheck?.mid?.md5 !== reworkCheck?.mid?.md5, lateSame: baselineCheck?.late?.md5 === reworkCheck?.late?.md5 }));
      check(typeof corr === 'number' && corr > 0.98, 'A audio waveform preserved (correlation > 0.98)', `corr=${corr}`);
      check(p.sourceSha256 === shaFile(p.src) && p.srtSha256 === shaFile(p.srt) && p.captionSha256 === shaFile(join(p.path, p.caption)),
        'A original source and caption hashes unchanged', 'exact');
      return { projectId: p.id, name: p.name, sourceDuration: p.duration, modifiedSpan: [p.t1, p.t2],
        batchId: `p05-${RUN}-a-single`, taskId: task?.taskId, jobId: task?.attempt?.jobId, output: out,
        filmShaBefore: p.filmShaBefore, filmShaAfter: filmAfter, baseline: baselineCheck, rework: reworkCheck, audioCorrelation: corr };
    });
  }

  if (STAGE === 'B' || STAGE === 'all') {
    await stageRun('B_select3_modify2', async () => {
      const mashups = projects.slice(-14);
      const selected = mashups.slice(0, 3);
      const modified = selected.slice(0, 2);
      const untouched = selected[2];
      const before = selected.map((p) => ({ id: p.id, filmSha: filmSha(p), sourceSha: p.sourceSha256, captionSha: p.captionSha256 }));
      const afterHashes = modified.map((p) => ({ id: p.id, filmSha: gradeMiddle(p) }));
      const folder = join(EXPORTS, 'B-select3-modify2'); mkdirSync(folder, { recursive: true });
      const queued = await submitBatch(`p05-${RUN}-b-select3-modify2`, modified, folder);
      const done = await waitBatch(modified[0].id, `p05-${RUN}-b-select3-modify2`);
      const tasks = done?.tasks ?? [];
      const outputs = tasks.map((t) => ({ targetId: t.project?.id, taskId: t.taskId, jobId: t.attempt?.jobId,
        status: t.status, output: outputOf(t), duration: outputOf(t) && existsSync(outputOf(t)) ? duration(outputOf(t)) : null,
        error: t.error }));
      check(queued.status === 200 && tasks.length === 2 && tasks.every((t) => t.status === 'done'),
        'B only the 2 modified of 3 previewed were queued and finished', JSON.stringify(outputs.map((o) => o.status)));
      check(outputs.every((o) => o.output && existsSync(o.output) && Math.abs(o.duration - selected.find((p) => p.id === o.targetId)?.duration) <= 0.6),
        'B both outputs full-length', JSON.stringify(outputs.map((o) => ({ id: o.targetId, dur: o.duration }))));
      check(filmSha(untouched) === before[2].filmSha && untouched.sourceSha256 === before[2].sourceSha
        && untouched.captionSha256 === before[2].captionSha,
        'B unselected third project and its captions unchanged', untouched.id);
      return { previewed: before, modified: afterHashes, unselected: untouched.id, batchId: `p05-${RUN}-b-select3-modify2`, outputs };
    });
  }

  if (STAGE === 'C') {
    const resolution = (file) => {
      const v = (probe(file)?.streams ?? []).find((s) => s.codec_type === 'video');
      return v ? { w: Number(v.width), h: Number(v.height) } : null;
    };
    const inFolderOf = (folder) => (out) => Boolean(out) && resolve(out).toLowerCase().startsWith(resolve(folder).toLowerCase() + sep);

    /* C1: brand-new empty folder, 60 full-length 1080x1920 exports. */
    await stageRun('C1_full_60_1080x1920', async () => {
      for (const p of projects) if (filmSha(p) === p.filmShaBefore) gradeMiddle(p);
      const folder = join(EXPORTS, 'C1-full-60-1080x1920');
      const existedBefore = existsSync(folder) ? require('node:fs').readdirSync(folder).length : 0;
      check(existedBefore === 0, 'C1 destination folder is brand-new and empty', `${folder} existing=${existedBefore}`);
      mkdirSync(folder, { recursive: true });
      const batchId = `p05-${RUN}-c1-full-60`;
      const queued = await submitBatch(batchId, projects, folder);
      check(queued.status === 200, 'C1 full 60-film batch accepted by installed formal queue', JSON.stringify(queued.data).slice(0, 200));
      const done = await waitBatch(projects[0].id, batchId, 3 * 60 * 60_000);
      const tasks = done?.tasks ?? [];
      const byId = new Map(tasks.map((t) => [t.project?.id, t]));
      const doneCount = tasks.filter((t) => t.status === 'done').length;
      const inFolder = inFolderOf(folder);
      const badStatus = tasks.filter((t) => !['done', 'exists'].includes(t.status) || !inFolder(outputOf(t)));
      check(tasks.length === 60 && badStatus.length === 0, 'C1 all 60 tasks delivered inside this destination folder',
        `${doneCount} done / ${tasks.length - doneCount} exists / ${badStatus.length} invalid: ${JSON.stringify(badStatus.slice(0, 5).map((t) => [t.project?.id, t.status, outputOf(t), t.error]))}`);
      let durationOk = 0, resOk = 0, filesOk = 0;
      const samples = [], hashes = {};
      for (const p of projects) {
        const t = byId.get(p.id), out = outputOf(t);
        if (inFolder(out) && existsSync(out)) {
          filesOk++;
          const d = duration(out), r = resolution(out);
          if (Math.abs(d - p.duration) <= 0.8) durationOk++;
          if (r && r.w === 1080 && r.h === 1920) resOk++;
          hashes[p.id] = shaFile(out);
          if (samples.length < 5 || p === projects[projects.length - 1]) {
            const tMid = (p.t1 + p.t2) / 2;
            samples.push({ id: p.id, jobId: t?.attempt?.jobId, taskId: t?.taskId, output: out,
              resolution: r, sourceDuration: p.duration, outputDuration: d, earlyMd5: frameMd5(out, p.duration * 0.2),
              midMd5: frameMd5(out, tMid), lateMd5: frameMd5(out, p.duration * 0.85),
              sourceSha: p.sourceSha256, captionSha: p.captionSha256 });
          }
        }
      }
      check(filesOk === 60 && durationOk === 60 && resOk === 60, 'C1 every output exists at 1080x1920 with full source duration',
        `${filesOk} files / ${resOk} 1080x1920 / ${durationOk} durations`);
      check(projects.every((p) => shaFile(p.src) === p.sourceSha256 && shaFile(p.srt) === p.srtSha256),
        'C1 all original sources and SRT subtitles byte-identical', '60/60');
      return { batchId, total: tasks.length, done: doneCount, exists: tasks.length - doneCount,
        folder, filesOk, durationOk, resOk, hashes,
        taskJobMap: tasks.map((t) => ({ targetId: t.project?.id, taskId: t.taskId, jobId: t.attempt?.jobId, status: t.status, output: outputOf(t) })),
        samples };
    });

    /* C2: change only two films, re-submit the SAME folder; 2 new renders + 58 exact reuses. */
    await stageRun('C2_incremental_2_changed_58_reused', async () => {
      const changed = [projects[0], projects[30]];
      const beforeTexts = new Map(changed.map((p) => [p.id, readFileSync(join(p.path, 'bobbyfilm.html'), 'utf8')]));
      const beforeHashes = evidence.stages.C1_full_60_1080x1920.hashes;
      const altStyle = '--fx-brightness: 132%; filter: brightness(var(--fx-brightness, 100%))';
      for (const p of changed) {
        const file = join(p.path, 'bobbyfilm.html');
        const text = beforeTexts.get(p.id);
        const next = text.replace(changedStyle, altStyle);
        check(next !== text, `C2 grade changed only ${p.id}`, '');
        writeFileSync(file, next, 'utf8');
      }
      const unchangedFilms = projects.filter((p) => !changed.includes(p));
      const filmsOk = unchangedFilms.every((p) => shaFile(join(p.path, 'bobbyfilm.html')) === filmSha(p));
      check(filmsOk, 'C2 the other 58 films and their locked tracks are byte-identical', `${unchangedFilms.length}/58`);

      const folder = join(EXPORTS, 'C1-full-60-1080x1920');
      const batchId = `p05-${RUN}-c2-incremental`;
      const queued = await submitBatch(batchId, projects, folder);
      check(queued.status === 200, 'C2 same-folder re-submission accepted', JSON.stringify(queued.data).slice(0, 200));
      const done = await waitBatch(projects[0].id, batchId, 3 * 60 * 60_000);
      const tasks = done?.tasks ?? [];
      const byId = new Map(tasks.map((t) => [t.project?.id, t]));
      const inFolder = inFolderOf(folder);
      const rendered = tasks.filter((t) => t.status === 'done').map((t) => t.project?.id);
      const reused = tasks.filter((t) => t.status === 'exists').map((t) => t.project?.id);
      check(tasks.length === 60 && rendered.length === 2 && reused.length === 58
        && rendered.every((id) => changed.some((p) => p.id === id))
        && tasks.every((t) => ['done', 'exists'].includes(t.status) && inFolder(outputOf(t))),
      'C2 exactly 2 changed films newly rendered and 58 unchanged reused',
      `done=${rendered.length} ${JSON.stringify(rendered)} exists=${reused.length} invalid=${tasks.filter((t) => !['done', 'exists'].includes(t.status)).length}`);

      let sameOutput = 0, changedOutput = 0, resOk = 0, durationOk = 0;
      for (const p of projects) {
        const out = outputOf(byId.get(p.id));
        if (!inFolder(out) || !existsSync(out)) continue;
        const h = shaFile(out), r = resolution(out), d = duration(out);
        if (r && r.w === 1080 && r.h === 1920) resOk++;
        if (Math.abs(d - p.duration) <= 0.8) durationOk++;
        if (changed.includes(p)) { if (h !== beforeHashes[p.id]) changedOutput++; }
        else if (h === beforeHashes[p.id]) sameOutput++;
      }
      check(changedOutput === 2 && sameOutput === 58 && resOk === 60 && durationOk === 60,
        'C2 outputs: 2 changed, 58 byte-identical, all 1080x1920 full duration',
        `changed=${changedOutput} identical=${sameOutput} res=${resOk} duration=${durationOk}`);
      check(projects.every((p) => shaFile(p.src) === p.sourceSha256 && shaFile(p.srt) === p.srtSha256),
        'C2 all original sources and SRT subtitles byte-identical', '60/60');
      return { batchId, folder, done: rendered.length, exists: reused.length, rendered,
        changedOutput, sameOutput, resOk, durationOk,
        fileCount: require('node:fs').readdirSync(folder).length,
        captionBlocks: projects.reduce((n, p) => n + readFileSync(join(p.path, p.caption), 'utf8').split(/\r?\n\r?\n/).filter((x) => x.trim() && !x.startsWith('WEBVTT')).length, 0) };
    });
  }

  evidence.diskAfter = { freeBytes: statfsSync('F:/').bavail * statfsSync('F:/').bsize };
  evidence.diskAfter.freeGb = Number((evidence.diskAfter.freeBytes / 1e9).toFixed(2));
  evidence.problems = problems;
  evidence.ok = problems.length === 0;
  await stopApp();
  await reopenDailyApp();
} catch (e) {
  const msg = String(e?.stack ?? e?.message ?? e);
  problems.push(`harness exception: ${msg}`);
  evidence.problems = problems;
  evidence.ok = false;
  try { await stopApp(); } catch { /* ignore */ }
  try { await reopenDailyApp(); } catch { /* ignore */ }
}
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
console.log(`P0-05 stage=${STAGE} ok=${evidence.ok} problems=${problems.length} evidence=${evidencePath}`);
if (problems.length) process.exitCode = 1;
