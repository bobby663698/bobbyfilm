#!/usr/bin/env node
// @ts-check
/**
 * P0-09 real stability and isolated interruption-recovery evidence on the installed Windows build.
 * Uses a private APPDATA/LOCALAPPDATA + BOBBYFILM_QA_PORT so the daily running Editor,
 * projects and confirmed exports are never touched.
 *
 * Covers: concurrent submissions, duplicate batch id / conflicting signature, cancellation,
 * failure reason + retry, abnormal exit during a running export, restart recovery, orphan
 * processes and isolated disk growth. Every first failure is preserved in the evidence.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const APP = process.env.BOBBYFILM_APP || 'F:/新建文件夹/bobbyfilm/bobbyfilm.exe';
const FFMPEG = process.env.BOBBYFILM_FFMPEG || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const PW = process.env.BOBBYFILM_PLAYWRIGHT || 'F:/新建文件夹/bobbyfilm/resources/cli/node_modules/playwright-core';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || join(require('node:os').tmpdir(), 'bf-stability-' + Date.now());
mkdirSync(OUT, {recursive:true});
const PROFILE = mkdtempSync(join(resolve(OUT), 'bf-qa-recovery-'));
const EDITOR_PORT = Number(process.env.BOBBYFILM_PORT_BASE || 28865);
const CDP_PORT = EDITOR_PORT + 4;
if(!Number.isInteger(EDITOR_PORT) || EDITOR_PORT < 10240 || CDP_PORT > 65535) throw Error('Bad QA port');
for(const dir of ['profile','local','roaming','shared','exports','data','temp']) mkdirSync(join(PROFILE,dir));
writeFileSync(join(PROFILE,'data','preferences.json'),JSON.stringify({tray:false,closeAsked:true}),{flag:'wx'});
mkdirSync(join(PROFILE, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(PROFILE, 'AppData', 'Local'), { recursive: true });
mkdirSync(join(PROFILE, 'home'), { recursive: true });
mkdirSync(join(PROFILE, 'projects'), { recursive: true });
writeFileSync(join(PROFILE, 'home', 'prefs.json'), JSON.stringify({ projectsFolder: join(PROFILE, 'projects') }, null, 2) + '\n');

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
const dirBytes = (dir) => {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const walk = (d) => {
    for (const e of require('node:fs').readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) total += statSync(p).size;
    }
  };
  walk(dir);
  return total;
};
const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
  encoding: 'utf8', timeout: 30000,
});
const ffmpeg = (...args) => {
  const r = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: 180000 });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}: ${String(r.stderr).trim().split(/\r?\n/).at(-1)}`);
};

let key = null;
let child = null;
const free = port => new Promise((resolve,reject)=>{
  const s=createServer();
  s.once('error',reject);
  s.listen(port,'127.0.0.1',()=>s.close(resolve));
});
const startApp = async () => {
  key = null;
  for(let i=EDITOR_PORT; i<=CDP_PORT; i++){
    if(!await waitFor(async()=>{await free(i);return true;},12000)) throw Error('QA port still occupied: '+i);
  }
  const env = {
    ...process.env,
    BOBBYFILM_QA_ROOT: PROFILE, BOBBYFILM_QA_PORT: String(EDITOR_PORT),
    BOBBYFILM_HOME: join(PROFILE, 'home'), BOBBYFILM_LIBRARY: join(PROFILE, 'projects'),
    BOBBYFILM_EXPORTS: join(PROFILE, 'exports'), BOBBYFILM_SHARED_HOME: join(PROFILE, 'shared'),
    HOME: join(PROFILE,'profile'), USERPROFILE: join(PROFILE,'profile'),
    APPDATA: join(PROFILE,'roaming'), LOCALAPPDATA: join(PROFILE,'local'),
    TMP: join(PROFILE,'temp'), TEMP: join(PROFILE,'temp'),
  };
  for(const k of ['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','BOBBYFILM_EDITOR_KEY','CODEX_HOME','CLAUDE_CONFIG_DIR']) delete env[k];
  child = spawn(APP, [`--remote-debugging-port=${CDP_PORT}`], { stdio: 'ignore', env, windowsHide: false });
  const ready = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${EDITOR_PORT}/api/health`, { signal: AbortSignal.timeout(1000) });
    return r.ok ? r.json() : null;
  }, 45000, 200);
  if (!ready) throw new Error('isolated Editor health never became ready');
  for (let i = 0; i < 40 && !key; i++) {
    const pages = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
    for (const page of pages) {
      const u = String(page?.url ?? '');
      if (!u.startsWith('http://127.0.0.1:' + EDITOR_PORT + '/')) continue;
      try { key = new URL(u).searchParams.get('key'); } catch { /* ignore malformed target */ }
      if (key) break;
    }
    if (!key) await sleep(250);
  }
  if (!key) throw new Error('Editor key not found on isolated CDP');
  return { pid: child.pid, health: ready };
};
const stopApp = async (abnormal = false) => {
  const pid = child?.pid;
  if (!pid || child.exitCode !== null) return pid;
  if (abnormal) {
    /* Simulate a crash: terminate immediately without giving shutdown handlers a turn. */
    child.kill();
  } else {
    ps(`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null }`);
    await waitFor(async () => (child?.exitCode !== null ? true : null), 10000, 200);
  }
  try { if (child && child.exitCode === null) child.kill(); } catch { /* ignore */ }
  await waitFor(async () => (child?.exitCode !== null ? true : null), 6000, 150);
  return pid;
};
const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`http://127.0.0.1:${EDITOR_PORT}${path}`, {
    method,
    headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};
/* batch routes are mounted at plugin root `/api/plugins/film/batches`, not under `/projects/:project` */
const batchesApi = (_pid, path, body, method) => api(`/api/plugins/film/batches${path}`, body, method);
const waitBatch = async (pid, batchId, wanted, ms = 180000) => {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    const r = await batchesApi(pid, `/${encodeURIComponent(batchId)}`);
    last = r.data?.batch;
    if (last?.tasks?.length && last.tasks.every((t) => wanted.includes(t.status))) return last;
    await sleep(700);
  }
  return last;
};

const problems = [];
const check = (ok, label, detail) => {
  if (!ok) problems.push(`${label}: ${detail}`);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${ok ? '' : ` -> ${String(detail).slice(0, 300)}`}`);
};
const RUN = Date.now().toString(36);
const evidence = { at: new Date().toISOString(), app: APP, profile: PROFILE, editorPort: EDITOR_PORT,
  isolation: 'isolated packaged app, temporary QA profile and independent ports',
  checks: {}, firstFailures: [] };

try {
  const launched = await startApp();
  evidence.initialLaunch = launched;
  const diskBefore = dirBytes(PROFILE);

  /* Create two isolated projects with real media and real films. */
  const mkProject = async (name, seconds, filename) => {
    const made = await api('/api/projects', { name });
    const project = made.data.project ?? made.data;
    const root = project.path;
    if (!root || dirname(resolve(root)) !== join(PROFILE,'projects')) throw Error('Unexpected QA project path');
    mkdirSync(join(root, 'assets'), { recursive: true });
    const src = join(root, 'assets', filename);
    ffmpeg('-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      `testsrc2=size=640x360:rate=25:duration=${seconds}`, '-c:v', 'libx264', '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', src);
    const filmApi = `/api/plugins/film/projects/${encodeURIComponent(project.id)}`;
    await api(`${filmApi}/film`, {});
    const edited = await api(`${filmApi}/edit`, {
      base: null,
      ops: [{ op: 'insert', clip: { id: 'v', src: `assets/${filename}`, at: 0, time: [0, seconds] }, track: { insert: 0 } }],
    });
    return { ...project, root, src, edited: edited.status === 200, rev: edited.data?.rev ?? null };
  };
  const shortProject = await mkProject('隔离稳定性-短片', 1.6, 'short.mp4');
  const longProject = await mkProject('隔离稳定性-长片', 24, 'long.mp4');
  check(Boolean(shortProject.edited && longProject.edited), 'isolated projects with real film created',
    JSON.stringify({ a: shortProject.rev, b: longProject.rev }));
  const outDir = join(PROFILE, 'exports');
  mkdirSync(outDir, { recursive: true });

  /* 1. Duplicate batch id and conflict. */
  const dupBody = { batchId: `stab-${RUN}-dup-01`, folder: outDir, preset: 'sd', targets: [{ id: shortProject.id }] };
  const [d1, d2] = await Promise.all([batchesApi(shortProject.id, '', dupBody), batchesApi(shortProject.id, '', dupBody)]);
  const conflict = await batchesApi(shortProject.id, '', { ...dupBody, targets: [{ id: longProject.id }] });
  const sameBatch = d1.status === 200 && d2.status === 200 && d1.data?.batch?.id === d2.data?.batch?.id &&
    d1.data?.batch?.tasks?.length === 1;
  check(sameBatch && conflict.status === 409, 'duplicate batchId idempotent and conflicting signature rejected',
    JSON.stringify({ d1: d1.status, d2: d2.status, id1: d1.data?.batch?.id, id2: d2.data?.batch?.id, conflict: conflict.status, conflictCode: conflict.data?.code }));
  evidence.checks.duplicateProtection = { sameBatch, conflictStatus: conflict.status, batchId: d1.data?.batch?.id };

  /* 2. Concurrent different batches: both survive and finish without serialisation failure.
     A fresh destination folder per run guarantees both are real renders, not dedupe hits. */
  const concDir = join(outDir, `conc-${RUN}`); mkdirSync(concDir, { recursive: true });
  const [c1, c2] = await Promise.all([
    batchesApi(shortProject.id, '', { batchId: `stab-${RUN}-conc-1`, folder: concDir, preset: 'sd', targets: [{ id: shortProject.id }] }),
    batchesApi(longProject.id, '', { batchId: `stab-${RUN}-conc-2`, folder: concDir, preset: 'sd', targets: [{ id: longProject.id }] }),
  ]);
  check(c1.status === 200 && c2.status === 200, 'concurrent batch submissions accepted', JSON.stringify({ c1: c1.status, c2: c2.status }));
  const conc1 = await waitBatch(shortProject.id, `stab-${RUN}-conc-1`, ['done', 'exists', 'failed', 'cancelled']);
  const conc2 = await waitBatch(longProject.id, `stab-${RUN}-conc-2`, ['done', 'exists', 'failed', 'cancelled']);
  check(conc1?.tasks?.[0]?.status === 'done' && conc2?.tasks?.[0]?.status === 'done', 'concurrent batches both finish',
    JSON.stringify({ a: conc1?.tasks?.[0]?.status, b: conc2?.tasks?.[0]?.status, errA: conc1?.tasks?.[0]?.error, errB: conc2?.tasks?.[0]?.error }));
  evidence.checks.concurrent = { a: conc1?.tasks?.[0], b: conc2?.tasks?.[0] };

  /* 3. Failure reason and retry: temporarily hide the source of a third project. */
  const failProject = await mkProject('隔离稳定性-失败重试', 1.4, 'retry.mp4');
  const hidden = join(failProject.root, 'assets', 'retry.hidden');
  copyFileSync(failProject.src, hidden);
  require('node:fs').unlinkSync(failProject.src);
  const failDir = join(outDir, `fail-${RUN}`); mkdirSync(failDir, { recursive: true });
  const failBatch = await batchesApi(failProject.id, '', { batchId: `stab-${RUN}-fail-01`, folder: failDir, preset: 'sd', targets: [{ id: failProject.id }] });
  const failed = await waitBatch(failProject.id, `stab-${RUN}-fail-01`, ['failed', 'cancelled', 'done', 'exists']);
  check(failed?.tasks?.[0]?.status === 'failed', 'missing media produces an honest failed status',
    JSON.stringify({ status: failed?.tasks?.[0]?.status, reason: failed?.tasks?.[0]?.reason, error: failed?.tasks?.[0]?.error }));
  copyFileSync(hidden, failProject.src);
  /* action routes require POST and the batch id of this run; both are verified by the returned status and new attempt */
  const retried = await batchesApi(failProject.id, `/${encodeURIComponent(`stab-${RUN}-fail-01`)}/tasks/${encodeURIComponent(failed.tasks[0].taskId)}/retry`, undefined, 'POST');
  let afterRetry = await waitBatch(failProject.id, `stab-${RUN}-fail-01`, ['done', 'exists', 'failed', 'cancelled', 'blocked']);
  /* Restoring the file changes the media fingerprint: the queue honestly blocks with `media-changed`
     and asks for `rebase` before it may render the restored media. That is the real recovery path. */
  let rebaseStatus = null;
  if (afterRetry?.tasks?.[0]?.status === 'blocked' && afterRetry.tasks[0].reason?.code === 'media-changed') {
    const rebase = await batchesApi(failProject.id, `/${encodeURIComponent(`stab-${RUN}-fail-01`)}/tasks/${encodeURIComponent(failed.tasks[0].taskId)}/rebase`, undefined, 'POST');
    rebaseStatus = rebase.status;
    afterRetry = await waitBatch(failProject.id, `stab-${RUN}-fail-01`, ['done', 'exists', 'failed', 'cancelled', 'blocked']);
  }
  check(retried.status === 200 && ['done', 'exists'].includes(afterRetry?.tasks?.[0]?.status) &&
    afterRetry?.tasks?.[0]?.attempts?.length > failed?.tasks?.[0]?.attempts?.length,
  'failed task retries to done after source restored',
    JSON.stringify({ status: retried.status, rebaseStatus, final: afterRetry?.tasks?.[0]?.status,
      reason: afterRetry?.tasks?.[0]?.reason, attempts: afterRetry?.tasks?.[0]?.attempts?.length, error: afterRetry?.tasks?.[0]?.error }));
  evidence.checks.failureRetry = { first: failed?.tasks?.[0], retryStatus: retried.status, rebaseStatus, afterRetry: afterRetry?.tasks?.[0] };

  /* 4. Cancel a task while it is running. Its own project + destination folder keep the content
     fingerprint distinct from earlier deliveries, so dedupe cannot finish it before cancellation. */
  const cancelProject = await mkProject('隔离稳定性-取消专用', 24, 'cancel.mp4');
  const cancelDir = join(outDir, `cancel-${RUN}`); mkdirSync(cancelDir, { recursive: true });
  const cancelBatch = await batchesApi(cancelProject.id, '', { batchId: `stab-${RUN}-cancel-01`, folder: cancelDir, preset: 'sd', targets: [{ id: cancelProject.id }] });
  const running = await waitFor(async () => {
    const b = await batchesApi(cancelProject.id, `/stab-${RUN}-cancel-01`);
    return b.data?.batch?.tasks?.[0]?.status === 'running' ? b.data.batch : null;
  }, 30000, 150);
  const cancelRes = running ? await batchesApi(cancelProject.id, `/${encodeURIComponent(`stab-${RUN}-cancel-01`)}/tasks/${encodeURIComponent(running.tasks[0].taskId)}/cancel`, undefined, 'POST') : null;
  const cancelled = await waitBatch(cancelProject.id, `stab-${RUN}-cancel-01`, ['cancelled', 'done', 'exists', 'failed'], 30000);
  check(Boolean(running) && cancelRes?.status === 200 && cancelled?.tasks?.[0]?.status === 'cancelled',
    'running task can be cancelled', JSON.stringify({ running: Boolean(running), cancel: cancelRes?.status, final: cancelled?.tasks?.[0]?.status }));
  evidence.checks.cancel = { running: Boolean(running), final: cancelled?.tasks?.[0] };

  /* 5. Abnormal exit during a live export, then restart and recover the saved queue. */
  const crashProject = await mkProject('隔离稳定性-中断专用', 24, 'crash.mp4');
  const crashDir = join(outDir, `crash-${RUN}`); mkdirSync(crashDir, { recursive: true });
  const interruptBatch = await batchesApi(crashProject.id, '', { batchId: `stab-${RUN}-crash-01`, folder: crashDir, preset: 'sd', targets: [{ id: crashProject.id }] });
  const interruptedBefore = await waitFor(async () => {
    const b = await batchesApi(crashProject.id, `/stab-${RUN}-crash-01`);
    return b.data?.batch?.tasks?.[0]?.status === 'running' ? b.data.batch : null;
  }, 30000, 150);
  const killedPid = await stopApp(true);
  evidence.checks.interruption = { batchCreated: interruptBatch.status === 200, wasRunningBeforeKill: Boolean(interruptedBefore), killedPid };
  const relaunched = await startApp();
  evidence.checks.interruption.relaunched = relaunched;
  const recovered = await waitBatch(crashProject.id, `stab-${RUN}-crash-01`, ['done', 'exists', 'failed', 'cancelled', 'waiting', 'blocked'], 60000);
  const recoveredTask = recovered?.tasks?.[0];
  const notStuckRunning = Boolean(recoveredTask && recoveredTask.status !== 'running');
  check(Boolean(interruptedBefore) && notStuckRunning, 'abnormal exit does not leave a task stuck running after restart',
    JSON.stringify({ before: interruptedBefore?.tasks?.[0]?.status, after: recoveredTask?.status, reason: recoveredTask?.reason, error: recoveredTask?.error }));
  let recoveredDone = recoveredTask;
  if (recoveredTask && ['failed', 'cancelled', 'waiting', 'blocked'].includes(recoveredTask.status)) {
    const retry = await batchesApi(crashProject.id, `/${encodeURIComponent(`stab-${RUN}-crash-01`)}/tasks/${encodeURIComponent(recoveredTask.taskId)}/retry`, undefined, 'POST');
    recoveredDone = (await waitBatch(crashProject.id, `stab-${RUN}-crash-01`, ['done', 'exists', 'failed', 'cancelled'], 180000))?.tasks?.[0];
    evidence.checks.interruption.retryStatus = retry.status;
  }
  check(['done', 'exists'].includes(recoveredDone?.status ?? ''), 'interrupted export completes after recovery/retry',
    JSON.stringify({ status: recoveredDone?.status, error: recoveredDone?.error }));
  evidence.checks.interruption.after = recoveredDone;

  /* 6. Isolation, disk growth, orphan processes. */
  const diskAfter = dirBytes(PROFILE);
  const finalPid = await stopApp(false);
  /* Only bobbyfilm.exe children count: the query's own powershell.exe command line contains the same
     profile / CDP strings and would otherwise match itself as a false-positive "orphan". */
  const orphanCmd = `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'bobbyfilm.exe' -and ($_.CommandLine -like '*${PROFILE.replace(/\\/g, '\\\\')}*' -or $_.CommandLine -like '*--remote-debugging-port=${CDP_PORT}*') } | Select-Object -ExpandProperty ProcessId`;
  const readOrphans = () => { const result = ps('$ErrorActionPreference="Stop"; '+orphanCmd); if(result.status!==0) throw Error("Orphan query failed"); return ((result.stdout || '').split(/\r?\n/).map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s) && Number(s) !== finalPid)); };
  const immediateOrphans = readOrphans();
  /* Chromium's utility process may finish its own teardown a moment after the main window closes */
  let orphanPids = immediateOrphans;
  for (let i = 0; i < 40 && orphanPids.length; i++) {
    await sleep(500);
    orphanPids = readOrphans();
  }
  check(orphanPids.length === 0, 'no orphan processes after shutdown', JSON.stringify({ immediate: immediateOrphans, final: orphanPids }));
  evidence.checks.isolation = {
    profile: PROFILE, diskBeforeBytes: diskBefore, diskAfterBytes: diskAfter,
    growthBytes: diskAfter - diskBefore, immediateOrphans, orphanPids, finalPid,
  };
} catch (e) {
  const msg = String(e?.stack ?? e?.message ?? e);
  problems.push(`harness exception: ${msg}`);
  evidence.firstFailures.push(msg);
  try { await stopApp(true); } catch { /* ignore */ }
}

evidence.problems = problems;
evidence.ok = problems.length === 0;
const file = join(OUT, 'p0-09-stability-recovery.json');
writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
console.log(`P0-09 stability evidence ok=${evidence.ok} problems=${problems.length} file=${file}`);

if (!evidence.ok) process.exitCode = 1;
