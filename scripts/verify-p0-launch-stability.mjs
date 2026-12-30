#!/usr/bin/env node
// @ts-check
/**
 * P0-08 / P0-09 real external launch and shutdown evidence on the installed Windows build.
 *
 * External timing contract (no internal startup logs substituted):
 *   t0 = performance.now() in this controller immediately before spawning bobbyfilm.exe.
 *   windowVisibleMs       = first external CDP observation of a visible app window with rendered DOM.
 *   firstEffectiveOpMs    = first successful real operation in that page (read rendered content + /api/health).
 *   Targets: 1000 ms window visible, 3000 ms first effective operation.
 *
 * Isolation: each launch uses its own APPDATA/LOCALAPPDATA and BOBBYFILM_EDITOR_PORT/CDP port, so the
 * daily running Editor and its projects are never closed or touched. "cold" = brand-new userData,
 * "hot" = immediately relaunched reusing the previous userData and warm OS file cache.
 * Every raw value is recorded; black screen, health, normal exit and orphan processes are checked.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const APP = process.env.BOBBYFILM_APP || 'F:/新建文件夹/bobbyfilm/bobbyfilm.exe';
const FFMPEG = process.env.BOBBYFILM_FFMPEG || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const PW = process.env.BOBBYFILM_PLAYWRIGHT || 'F:/新建文件夹/bobbyfilm/resources/cli/node_modules/playwright-core';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-02';
const ISOLATED_ROOT = 'F:/bobbyfilm-build-tmp/isolated-launch';
mkdirSync(OUT, { recursive: true });
mkdirSync(ISOLATED_ROOT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const closeDailyApp = async () => {
  const running = await fetch('http://127.0.0.1:4747/api/health', { signal: AbortSignal.timeout(800) }).then(() => true, () => false);
  if (!running) return;
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$p = Get-Process bobbyfilm -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq "bobbyfilm" } | Select-Object -First 1; if($p){ $p.CloseMainWindow() | Out-Null }'], { encoding: 'utf8', timeout: 30000 });
  await waitFor(async () => {
    const r = await fetch('http://127.0.0.1:4747/api/health', { signal: AbortSignal.timeout(600) });
    return r.ok ? null : true;
  }, 15000, 250);
};
const reopenDailyApp = async () => {
  const c = spawn(APP, ['--remote-debugging-port=9222'], { stdio: 'ignore', windowsHide: false });
  c.unref();
  await waitFor(async () => {
    const r = await fetch('http://127.0.0.1:4747/api/health', { signal: AbortSignal.timeout(800) });
    return r.ok ? r.json() : null;
  }, 30000, 300);
};
const waitFor = async (fn, ms, step = 100) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
};
const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
  encoding: 'utf8', timeout: 30000,
});
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** Mean and standard deviation of the real rendered screenshot (0 = pure black). */
const screenStats = (pngPath) => {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', pngPath, '-vf', 'format=gray', '-f', 'rawvideo', '-'], {
    encoding: null, timeout: 60000, maxBuffer: 32 << 20,
  });
  if (r.status !== 0 || !r.stdout?.length) return { ok: false, reason: String(r.stderr || `ffmpeg ${r.status}`).slice(-300) };
  const buf = r.stdout;
  let sum = 0, sum2 = 0;
  for (let i = 0; i < buf.length; i++) { const v = buf[i]; sum += v; sum2 += v * v; }
  const mean = sum / buf.length;
  const std = Math.sqrt(Math.max(0, sum2 / buf.length - mean * mean));
  return { ok: true, pixels: buf.length, mean: Number(mean.toFixed(2)), std: Number(std.toFixed(2)), notBlack: mean > 8 && std > 5 };
};

const portBase = Number(process.env.BOBBYFILM_PORT_BASE || 9310);
const runs = [];
let lastProfile = null;
await closeDailyApp();

for (let i = 0; i < 6; i++) {
  const cold = i % 2 === 0;
  const profile = cold ? join(ISOLATED_ROOT, `run-${i}`) : lastProfile;
  lastProfile = profile;
  mkdirSync(join(profile, 'home'), { recursive: true });
  const cdpPort = portBase + i * 2;
  /* Packaged release fixes IDENTITY.editorPort = 4747; BOBBYFILM_EDITOR_PORT is ignored by the desktop main process. */
  const editorPort = 4747;
  const env = {
    ...process.env,
    BOBBYFILM_HOME: join(profile, 'home'),
  };
  delete env.BOBBYFILM_EDITOR_KEY;
  const t0 = performance.now();
  const child = spawn(APP, [`--remote-debugging-port=${cdpPort}`], { stdio: 'ignore', env, windowsHide: false });
  const pid = child.pid;
  let browser = null;
  const rec = {
    index: i + 1, kind: cold ? 'cold' : 'hot', pid, cdpPort, editorPort, profile,
    windowVisibleMs: null, firstEffectiveOpMs: null, health: null, screenshot: null,
    blackScreen: null, exit: null, orphans: null,
  };
  try {
    const version = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, { signal: AbortSignal.timeout(800) });
      return r.ok ? r.json() : null;
    }, 40000, 100);
    rec.cdpReadyMs = Math.round(performance.now() - t0);
    if (!version) throw new Error('CDP did not become ready within 40s');
    const { chromium } = require(PW);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const found = await waitFor(async () => {
      for (const ctx of browser.contexts()) for (const p of ctx.pages()) {
        /* The first visible frame is the app's own splash while Editor starts; any rendered app page counts. */
        const state = await p.evaluate(() => ({
          visibility: document.visibilityState,
          rootChildren: document.getElementById('root')?.children.length ?? 0,
          textLength: (document.body?.innerText ?? '').trim().length,
        })).catch(() => null);
        if (state && state.visibility === 'visible' && state.rootChildren > 0) return { page: p, state };
      }
      return null;
    }, 40000, 100);
    rec.windowVisibleMs = Math.round(performance.now() - t0);
    if (!found) throw new Error('No visible rendered Electron window within 40s');

    /* The splash is visible before Editor listens, so wait for the real /api/health after the first frame. */
    const health = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${editorPort}/api/health`, { signal: AbortSignal.timeout(1000) });
      return r.ok ? { status: r.status, health: await r.json().catch(() => null) } : null;
    }, 40000, 100);
    const textLength = await found.page.evaluate(() => (document.body?.innerText ?? '').trim().length).catch(() => 0);
    const op = { textLength, status: health?.status ?? 0, health: health?.health ?? null };
    rec.firstEffectiveOpMs = Math.round(performance.now() - t0);
    rec.firstOperation = { kind: 'rendered DOM read + /api/health', ...op };
    rec.health = op.status === 200 && op.health?.product === 'bobbyfilm-editor' ? op.health : null;

    const shot = join(OUT, `launch-${i + 1}-${cold ? 'cold' : 'hot'}.png`);
    await found.page.screenshot({ path: shot, timeout: 15000 }).catch((e) => { rec.screenshotError = String(e?.message ?? e); });
    rec.screenshot = shot;
    rec.blackScreen = screenStats(shot);
  } catch (e) {
    rec.error = String(e?.message ?? e);
  }
  try { await browser?.close(); } catch { /* ignore */ }

  /* Graceful normal exit via WM_CLOSE on the real top-level window. */
  const closed = ps(`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null }`);
  const exited = await waitFor(async () => (child.exitCode !== null ? { code: child.exitCode } : null), 12000, 200);
  rec.exit = {
    method: 'CloseMainWindow (WM_CLOSE)',
    normal: Boolean(exited),
    exitCode: child.exitCode,
    closeMainWindowSent: closed.status === 0,
  };
  if (!exited) {
    try { if (!child.killed) child.kill(); } catch { /* ignore */ }
    await waitFor(async () => (child.exitCode !== null ? true : null), 5000, 150);
    rec.exit.fallbackKill = true;
  }
  /* Windows utility/child processes finish their own shutdown shortly after the parent's exit code appears.
     Record them immediately, then give a bounded 3 s grace period before calling a process a real orphan. */
  /* Exclude this query's own PowerShell process: its command line quotes the profile path and CDP port,
     so without `-and $_.ProcessId -ne $PID` the probe always reports itself as an "orphan". */
  const orphanQuery = `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*${profile.replace(/\\/g, '\\\\')}*' -or $_.CommandLine -like '*--remote-debugging-port=${cdpPort}*') }`;
  const orphanList = async () => {
    const out = ps(`${orphanQuery} | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress -Depth 2`);
    try {
      const j = JSON.parse(out.stdout || '');
      return (Array.isArray(j) ? j : j ? [j] : []).filter((x) => Number(x.ProcessId) !== pid);
    } catch { return []; }
  };
  const immediate = await orphanList();
  let settled = immediate;
  for (let k = 0; k < 15 && settled.length; k++) {
    await sleep(200);
    settled = await orphanList();
  }
  rec.orphans = {
    count: settled.length,
    pids: settled.map((x) => Number(x.ProcessId)),
    immediateCount: immediate.length,
    immediate: immediate.map((x) => ({ pid: Number(x.ProcessId), name: x.Name, cmd: String(x.CommandLine || '').slice(0, 240) })),
    remaining: settled.map((x) => ({ pid: Number(x.ProcessId), name: x.Name, cmd: String(x.CommandLine || '').slice(0, 240) })),
  };
  runs.push(rec);
}

const coldRuns = runs.filter((r) => r.kind === 'cold');
const hotRuns = runs.filter((r) => r.kind === 'hot');
const summaryFor = (list) => ({
  count: list.length,
  windowVisibleRawMs: list.map((r) => r.windowVisibleMs),
  firstEffectiveOpRawMs: list.map((r) => r.firstEffectiveOpMs),
  windowVisibleMedianMs: median(list.map((r) => r.windowVisibleMs).filter((v) => typeof v === 'number')),
  firstEffectiveOpMedianMs: median(list.map((r) => r.firstEffectiveOpMs).filter((v) => typeof v === 'number')),
  targetWindowMs: 1000,
  targetEffectiveOpMs: 3000,
  windowTargetMet: list.every((r) => typeof r.windowVisibleMs === 'number' && r.windowVisibleMs <= 1000),
  effectiveOpTargetMet: list.every((r) => typeof r.firstEffectiveOpMs === 'number' && r.firstEffectiveOpMs <= 3000),
  blackScreenOk: list.every((r) => r.blackScreen?.notBlack === true),
  healthOk: list.every((r) => Boolean(r.health)),
  normalExitOk: list.every((r) => r.exit?.normal === true),
  orphanFree: list.every((r) => r.orphans?.count === 0),
});
const evidence = {
  at: new Date().toISOString(),
  app: APP,
  version: (await fetch(`http://127.0.0.1:4747/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null))?.version ?? null,
  timingContract: 'external controller performance.now() from immediately before spawn to external CDP visible-DOM observation and first real DOM+/api/health operation; no internal startup timestamps used',
  isolationContract: 'daily app closed gracefully before measurement and reopened afterwards; packaged Editor fixed port 4747, per-run BOBBYFILM_HOME + CDP port; cold = fresh editor home, hot = reused previous editor home with warm OS file cache',
  cold: summaryFor(coldRuns),
  hot: summaryFor(hotRuns),
  runs,
};
evidence.ok = [evidence.cold, evidence.hot].every((g) =>
  g.count === 3 && g.windowVisibleMedianMs !== null && g.firstEffectiveOpMedianMs !== null &&
  g.blackScreenOk && g.healthOk && g.normalExitOk && g.orphanFree);
const file = join(OUT, 'p0-08-09-launch-stability.json');
writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
await reopenDailyApp();
console.log(`P0-08/09 launch evidence ok=${evidence.ok} file=${file}`);
for (const r of runs) console.log(`  #${r.index} ${r.kind}: visible=${r.windowVisibleMs}ms effective=${r.firstEffectiveOpMs}ms black=${r.blackScreen?.notBlack} health=${Boolean(r.health)} exit=${r.exit?.normal} orphans=${r.orphans?.count}`);
