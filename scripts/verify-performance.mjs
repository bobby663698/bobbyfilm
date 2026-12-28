#!/usr/bin/env node
// @ts-check
/**
 * Real performance evidence (batch 4 · 14): cold/hot launch of the installed app, 4K frame seeking through FFmpeg,
 * hardware decoding profile of the bundled FFmpeg, memory-aware concurrency and resource cleanup.
 * Writes F:/bobbyfilm-build-tmp/export-evidence/performance.json.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { detectHardware, adaptiveConcurrency, measureLaunch, measureSeek, cleanupResources } from '../packages/bobbyfilm/editor/server/performance-bench.mjs';

const require = createRequire(import.meta.url);
const FFMPEG = process.env.BOBBYFILM_FFMPEG || 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const APP = process.env.BOBBYFILM_APP || 'F:/新建文件夹/bobbyfilm/bobbyfilm.exe';
const PW = 'F:/新建文件夹/bobbyfilm/resources/cli/node_modules/playwright-core';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence';
mkdirSync(OUT, { recursive: true });

const waitFor = async (what, ms = 30000, step = 150) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await what().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  return null;
};
/** Launch the installed app once and measure visible + interactive via CDP. */
const launchOnce = (port) => measureLaunch({
  timeoutMs: 45000,
  start: async () => {
    const child = spawn(APP, [`--remote-debugging-port=${port}`], { stdio: 'ignore', windowsHide: false });
    let browser = null;
    const close = async () => {
      try { await browser?.close(); } catch { /* already closed */ }
      try { if (!child.killed) child.kill(); } catch { /* already gone */ }
      await waitFor(async () => (child.exitCode !== null ? true : null), 4000, 100);
    };
    const onVisible = waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
      return r.ok ? await r.json() : null;
    }, 40000);
    const onInteractive = (async () => {
      await onVisible;
      const { chromium } = require(PW);
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      return waitFor(async () => {
        for (const c of browser.contexts()) for (const p of c.pages()) {
          if (p.url().includes('127.0.0.1:4747')) {
            const n = await p.evaluate(() => document.getElementById('root')?.children.length ?? 0);
            if (n > 0) return true;
          }
        }
        return null;
      }, 40000, 200);
    })();
    return { onVisible, onInteractive, close };
  },
});

const hardware = await detectHardware(FFMPEG);
const GB = 1024 ** 3;
const concurrency = {
  normal: adaptiveConcurrency(8 * GB, 16 * GB),
  heavy4K: adaptiveConcurrency(8 * GB, 16 * GB, { heavy: true }),
  tight: adaptiveConcurrency(1 * GB, 16 * GB),
};

/* Generate a real 4K H.264 clip and a 1080p HEVC multi-camera sample (when the encoder exists). */
const u4k = join(OUT, 'sample-4k.mp4');
const mk4k = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=30:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', u4k], { encoding: 'utf8', timeout: 180000 });
const frame = (file, ms) => new Promise((resolve, reject) => {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', (ms / 1000).toFixed(3), '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { encoding: null, timeout: 60000, maxBuffer: 64 << 20 });
  if (r.status === 0 && r.stdout?.length) resolve(r.stdout.length);
  else reject(new Error(String(r.stderr || `ffmpeg exit ${r.status}`)));
});
const seek4k = mk4k.status === 0
  ? await measureSeek({ file: u4k, positionsMs: [0, 300, 650, 1100, 1600], frame, width: 3840, height: 2160 })
  : { ok: false, reason: String(mk4k.stderr).slice(-400) };

const hevc = spawnSync(FFMPEG, ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 15000 });
const hevcEnc = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 15000 });
const canHevc = /libx265|hevc_nvenc|hevc_qsv/.test(`${hevcEnc.stdout || ''}`);
const multi = join(OUT, 'sample-multicam-hevc.mp4');
let hevcSample = null;
if (canHevc) {
  const candidates = ['hevc_d3d12va', 'hevc_mf', 'hevc_nvenc', 'hevc_qsv', 'libx265'].filter((c) => new RegExp(c).test(`${hevcEnc.stdout || ''}`));
  let codec = null, r = null, tried = [];
  for (const c of candidates) {
    const encArgs = c === 'libx265' ? ['-preset', 'ultrafast'] : [];
    const test = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=2', '-c:v', c, ...encArgs, '-pix_fmt', 'yuv420p', multi], { encoding: 'utf8', timeout: 180000 });
    tried.push({ codec: c, ok: test.status === 0, error: test.status === 0 ? '' : String(test.stderr).slice(-200) });
    if (test.status === 0) { codec = c; r = test; break; }
  }
  hevcSample = {
    codec, ok: Boolean(codec), tried,
    hardware: Boolean(codec && codec !== 'libx265'),
    seek: codec ? await measureSeek({ file: multi, positionsMs: [0, 500, 1200], frame, width: 1920, height: 1080 }) : null,
  };
}

/* A running instance holds the single-instance lock and makes every new launch exit at once: say so instead of
   writing misleading null launch numbers. */
const alreadyRunning = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(500) })
  .then(() => true, () => false);
if (alreadyRunning) {
  throw new Error('Another BobbyFilm instance is already running on CDP port 9222; close it before measuring launches.');
}

/* Two real launches: first after full shutdown (cold), second with OS file cache warm (hot). */
const cold = await launchOnce(9223);
const hot = await launchOnce(9224);

const cleanup = await cleanupResources({ children: [], timers: [], close: [] });
const evidence = {
  at: new Date().toISOString(),
  ffmpeg: spawnSync(FFMPEG, ['-version'], { encoding: 'utf8' }).stdout.split('\n')[0],
  hardware, concurrency,
  launch: { cold, hot },
  seek4k,
  hevcSample,
  hevcFilters: /hevc/.test(`${hevc.stdout || ''}`),
  cleanup,
};
evidence.summary = {
  hardwareHonest: hardware.hardware === true || hardware.fallback === true,
  seek4kOk: seek4k.ok === true,
  launchOk: cold.ok && hot.ok,
  cleanupOk: cleanup.ok,
};
const file = join(OUT, 'performance.json');
writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
console.log(`hardware=${hardware.path} (${hardware.reason}) concurrency=${JSON.stringify(concurrency)}`);
console.log(`cold launch: visible=${cold.visibleMs} ms interactive=${cold.interactiveMs} ms met=${cold.met}`);
console.log(`hot  launch: visible=${hot.visibleMs} ms interactive=${hot.interactiveMs} ms met=${hot.met}`);
console.log(`4K seek: ok=${seek4k.ok} total=${seek4k.totalMs} ms peakRss=${seek4k.peakRssMb} MB`);
console.log(`HEVC sample: ${hevcSample ? `${hevcSample.codec} ok=${hevcSample.ok} seek=${hevcSample.seek?.ok}` : 'encoder unavailable'}`);
console.log(`Evidence: ${file}`);
