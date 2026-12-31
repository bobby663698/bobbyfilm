#!/usr/bin/env node
// @ts-check
/**
 * P0-08 / P0-09 real external launch and shutdown evidence on the installed Windows build.
 *
 * External timing contract (no internal startup logs substituted):
 *   t0 = performance.now() in this controller immediately before spawning bobbyfilm.exe.
 *   windowVisibleMs       = first external CDP observation of a visible app window with rendered DOM.
 *   firstEffectiveOpMs    = first click with a visible sidebar state change after /api/health.
 *   Targets: 1000 ms window visible, 3000 ms first effective operation.
 *
 * Isolation: each launch uses its own data, home, library, export and cache roots and ports, so the
 * daily running Editor and its projects are never closed or touched. "cold" = brand-new userData,
 * "hot" = immediately relaunched reusing the previous userData and warm OS file cache.
 * Every raw value is recorded; black screen, health, normal exit and orphan processes are checked.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const APP = process.env.BOBBYFILM_APP || 'F:/新建文件夹/bobbyfilm/bobbyfilm.exe';
const FFMPEG = process.env.BOBBYFILM_FFMPEG || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const PW = process.env.BOBBYFILM_PLAYWRIGHT || 'F:/新建文件夹/bobbyfilm/resources/cli/node_modules/playwright-core';
const OUT = resolve(process.env.BOBBYFILM_EVIDENCE_DIR || mkdtempSync(join(tmpdir(), 'bf-startup-')));
mkdirSync(OUT, { recursive: true });
const ISOLATED_ROOT = mkdtempSync(join(OUT, 'profiles-'));
const { chromium } = require(PW);
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const checkPort = (port) => new Promise((resolve, reject) => {
  const srv = createServer();
  srv.once('error', reject);
  srv.listen(port, '127.0.0.1', () => srv.close(resolve));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, step = 100) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
};
const ps = (script) => spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
  encoding: 'utf8', windowsHide: true, timeout: 30000,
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

const portBase = Number(process.env.BOBBYFILM_PORT_BASE || 28350);
if (!Number.isInteger(portBase) || portBase < 10000 || portBase > 65506) throw Error('Choose a safe port range');
const runs = [];
let lastProfile = null;


for (let i = 0; i < 6; i++) {
  const cold = i % 2 === 0;
  const profile = cold ? join(ISOLATED_ROOT, 'bf-qa-' + i) : lastProfile;
  lastProfile = profile;
  for (const name of ['home', 'data', 'projects', 'exports', 'shared', 'community', 'profile', 'roaming', 'local', 'temp']) {
    mkdirSync(join(profile, name), { recursive: true });
  }
  // A fresh Windows profile normally prompts to minimize to the tray. Select Quit on close in
  // the disposable profile only. This exercises the real busy check and complete shutdown.
  if (cold) writeFileSync(join(profile, 'data', 'preferences.json'), JSON.stringify({ tray: false, closeAsked: true }), { flag: 'wx' });
  const editorPort = portBase + Math.floor(i / 2) * 5;
  const cdpPort = editorPort + 4;
  for (let port = editorPort; port <= cdpPort; port++) await checkPort(port);
  const env = {
    ...process.env,
    BOBBYFILM_QA_ROOT: profile, BOBBYFILM_QA_PORT: String(editorPort),
    BOBBYFILM_HOME: join(profile, 'home'), BOBBYFILM_LIBRARY: join(profile, 'projects'),
    BOBBYFILM_EXPORTS: join(profile, 'exports'), BOBBYFILM_SHARED_HOME: join(profile, 'shared'),
    HOME: join(profile, 'profile'), USERPROFILE: join(profile, 'profile'),
    APPDATA: join(profile, 'roaming'), LOCALAPPDATA: join(profile, 'local'),
    TMP: join(profile, 'temp'), TEMP: join(profile, 'temp'),
  };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'BOBBYFILM_EDITOR_KEY', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR']) delete env[k];
  const t0 = performance.now();
  const child = spawn(APP, [`--remote-debugging-port=${cdpPort}`], { stdio: 'ignore', env, windowsHide: false });
  const pid = child.pid;
  if (!pid) throw new Error('Could not start the application');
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
    }, 20000, 30);
    rec.cdpReadyMs = Math.round(performance.now() - t0);
    if (!version) throw new Error('CDP did not become ready within 20s');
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
    }, 20000, 30);
    if (!found) throw new Error('No visible rendered Electron window within 20s');
    rec.windowVisibleMs = Math.round(performance.now() - t0);

    /* The splash is visible before Editor listens, so wait for the real /api/health after the first frame. */
    const health = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${editorPort}/api/health`, { signal: AbortSignal.timeout(1000) });
      return r.ok ? { status: r.status, health: await r.json().catch(() => null) } : null;
    }, 20000, 30);
    rec.healthReadyMs = Math.round(performance.now() - t0);
    rec.health = health?.status === 200 && health.health?.product === 'bobbyfilm-editor' ? health.health : null;
    if (!rec.health) throw new Error('Isolated Editor did not answer');
    const interactive = await waitFor(async () => {
      for (const c of browser.contexts()) for (const p of c.pages()) {
        if (!p.url().startsWith('http://127.0.0.1:' + editorPort + '/')) continue;
        const op = await p.evaluate(() => {
          const button = [...document.querySelectorAll('button')].find(el => !el.disabled && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
          const textLength = (document.body?.innerText ?? '').trim().length;
          if (document.visibilityState !== 'visible' || !button || !textLength) return null;
          button.focus({ preventScroll: true });
          return document.activeElement === button ? { textLength, focused: true } : null;
        }).catch(() => null);
        if (op) return { page: p, op };
      }
      return null;
    }, 15000, 30);
    if (!interactive) throw new Error('The real project home never took focus');
    // The enabled focus target may already exist while the project list is still loading.
    // Time a real pointer interaction through to a visible state change, then restore the profile.
    rec.focusMs = Math.round(performance.now() - t0);
    const toggle = interactive.page.locator('[data-project-sidebar-trigger]').first();
    await toggle.waitFor({ state: 'visible', timeout: 15000 });
    const before = await toggle.getAttribute('aria-expanded');
    if (before !== 'true' && before !== 'false') throw Error('Missing sidebar state');
    const after = before === 'true' ? 'false' : 'true';
    await toggle.click({ timeout: 10000 });
    await interactive.page.locator('[data-project-sidebar-trigger][aria-expanded="' + after + '"]').first()
      .waitFor({ state: 'visible', timeout: 10000 });
    const panel = interactive.page.locator('[data-project-sidebar]').first();
    await panel.waitFor({ state: after === 'true' ? 'visible' : 'hidden', timeout: 10000 });
    rec.firstEffectiveOpMs = Math.round(performance.now() - t0);
    rec.firstOperation = { kind: 'click Editor sidebar and observe changed panel + health', before, after, ...interactive.op };
    await toggle.click({ timeout: 10000 });
    await panel.waitFor({ state: before === 'true' ? 'visible' : 'hidden', timeout: 10000 });
    const shot = join(OUT, `launch-${i + 1}-${cold ? 'cold' : 'hot'}.png`);
    await interactive.page.screenshot({ path: shot, timeout: 15000 }).catch((e) => { rec.screenshotError = String(e?.message ?? e); });
    rec.screenshot = shot;
    rec.blackScreen = screenStats(shot);
  } catch (e) {
    rec.error = String(e?.message ?? e);
  }
  try { await browser?.close(); } catch { /* ignore */ }

  /* Graceful normal exit via WM_CLOSE on the real top-level window. */
  const closed = ps(`$p = Get-Process -Id ${pid} -ErrorAction Stop; if (!$p.CloseMainWindow()) { exit 1 }`);
  const exited = await waitFor(async () => (child.exitCode !== null ? { code: child.exitCode } : null), 12000, 200);
  rec.exit = {
    method: 'CloseMainWindow (WM_CLOSE), isolated preference tray=false',
    normal: closed.status === 0 && exited?.code === 0,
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
  const orphanQuery = `Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*${profile.replaceAll("'", "''")}*' -or $_.CommandLine -like '*--remote-debugging-port=${cdpPort}*') }`;
  const orphanList = async () => {
    const out = ps(`${orphanQuery} | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress -Depth 2`);
    try {
      if (out.status !== 0 || out.stderr?.trim()) throw Error('unavailable');
      const j = JSON.parse(out.stdout.trim() || '[]');
      return (Array.isArray(j) ? j : j ? [j] : []).filter((x) => Number(x.ProcessId) !== pid);
    } catch { rec.orphanCheckUnavailable = true; return []; }
  };
  const immediate = await orphanList();
  let settled = immediate;
  for (let k = 0; k < 15 && settled.length; k++) {
    await sleep(200);
    settled = await orphanList();
  }
  rec.orphans = {
    count: rec.orphanCheckUnavailable ? null : settled.length,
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
  version: runs.find((run) => run.health)?.health.version ?? null,
  timingContract: 'external spawn to CDP visible rendered DOM, then click and observe the sidebar change with a healthy Editor',
  isolationContract: 'each cold run gets its own QA root and ports, warm uses that same root, no daily app touched',
  cold: summaryFor(coldRuns),
  hot: summaryFor(hotRuns),
  runs,
};
evidence.ok = [evidence.cold, evidence.hot].every((g) =>
  g.count === 3 && g.windowVisibleMedianMs !== null && g.firstEffectiveOpMedianMs !== null &&
  g.windowTargetMet && g.effectiveOpTargetMet && g.blackScreenOk && g.healthOk && g.normalExitOk && g.orphanFree);
const file = join(OUT, 'p0-08-09-launch-stability.json');
writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
if (!evidence.ok) process.exitCode = 1;
console.log(`P0-08/09 launch evidence ok=${evidence.ok} file=${file}`);
for (const r of runs) console.log(`  #${r.index} ${r.kind}: visible=${r.windowVisibleMs}ms effective=${r.firstEffectiveOpMs}ms black=${r.blackScreen?.notBlack} health=${Boolean(r.health)} exit=${r.exit?.normal} orphans=${r.orphans?.count}`);
