// @ts-check
/**
 * Performance and stability measurements (第 4 批 14): cold/hot launch timing (first visible window vs. interactive),
 * real 4K seek/frame timings, hardware decoding selection with an honest software fallback, memory-aware concurrency,
 * and resource cleanup. Nothing here invents a result: when a GPU or a 4K sample is absent, the report says so.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
/** @param {unknown} e */
const errText = (e) => e instanceof Error ? e.message : String(e);

/** Choose hardware decoding only when the installed ffmpeg really lists it; otherwise say software and why. */
export function hardwareProfile(hwaccels = '', { windows = process.platform === 'win32' } = {}) {
  const list = String(hwaccels ?? '').split(/[\r\n,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const name of windows ? ['d3d11va', 'qsv', 'dxva2'] : ['videotoolbox', 'vaapi']) {
    if (list.includes(name)) return { path: name, hardware: true, fallback: false, reason: `ffmpeg lists ${name}` };
  }
  return { path: 'software', hardware: false, fallback: true, reason: windows ? 'no d3d11va/qsv/dxva2 in ffmpeg -hwaccels' : 'no hardware accelerator in ffmpeg -hwaccels' };
}

/** Read the accelerators the installed ffmpeg actually offers. */
export async function detectHardware(ffmpeg = 'ffmpeg') {
  try {
    const { stdout } = await run(ffmpeg, ['-hide_banner', '-hwaccels'], { windowsHide: true, timeout: 15000 });
    return hardwareProfile(stdout);
  } catch (e) {
    return { path: 'software', hardware: false, fallback: true, reason: `ffmpeg -hwaccels failed: ${errText(e).trim()}` };
  }
}

/**
 * Concurrency that follows available memory, never exceeding `max` and never below 1. `freeMemBytes` can come from
 * `os.freemem()`, `totalMemBytes` from `os.totalmem()`. Heavy 4K / GPU work uses a smaller share.
 */
/** @param {number} freeMemBytes @param {number} totalMemBytes @param {{ max?: number, heavy?: boolean }} [opts] */
export function adaptiveConcurrency(freeMemBytes, totalMemBytes, { max = 4, heavy = false } = {}) {
  const free = Number(freeMemBytes) || 0;
  const total = Math.max(1, Number(totalMemBytes) || 1);
  const share = heavy ? 0.12 : 0.25;
  const n = Math.floor((free * share) / (512 << 20));
  return Math.max(1, Math.min(max, n || 1));
}

/**
 * Measure first visible window and interactive response of `start({ onVisible, onInteractive })`, with a hard timeout
 * and guaranteed cleanup. `onVisible` / `onInteractive` return promises that resolve when the app reaches that state.
 * The clock starts at process launch, so an empty window is never counted as interactive.
 * @param {{ start: () => Promise<{ onVisible: Promise<void>, onInteractive: Promise<void>, close: () => Promise<void> | void }>, timeoutMs?: number }} opts
 */
export async function measureLaunch({ start, timeoutMs = 30000 }) {
  const t0 = performance.now();
  let app = null;
  let timer = null;
  const timeout = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error(`launch timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    app = await start();
    await Promise.race([app.onVisible, timeout]);
    const visibleMs = Math.round(performance.now() - t0);
    await Promise.race([app.onInteractive, timeout]);
    const interactiveMs = Math.round(performance.now() - t0);
    return { ok: true, visibleMs, interactiveMs, target: '1s window / 3s interactive', met: visibleMs <= 1000 && interactiveMs <= 3000 };
  } catch (e) {
    return { ok: false, reason: errText(e), visibleMs: null, interactiveMs: null, met: false };
  } finally {
    if (timer) clearTimeout(timer);
    if (app?.close) await Promise.resolve(app.close()).catch(() => {});
  }
}

/**
 * Time real seeks and frame extraction on a file (e.g. a 4K H.264/HEVC clip) through the project's own frame
 * function, reporting a per-position breakdown and peak RSS. Never treats a missing sample as a pass.
 * @param {{ file: string, positionsMs: number[], frame: (file: string, ms: number) => Promise<unknown>, width?: number, height?: number }} opts
 */
export async function measureSeek({ file, positionsMs, frame, width = 3840, height = 2160 }) {
  const out = [];
  const t0 = performance.now();
  for (const ms of positionsMs) {
    const s = performance.now();
    try {
      await frame(file, ms);
      out.push({ atMs: ms, ok: true, elapsedMs: Math.round(performance.now() - s) });
    } catch (e) {
      out.push({ atMs: ms, ok: false, elapsedMs: Math.round(performance.now() - s), reason: errText(e) });
    }
  }
  const usage = process.resourceUsage();
  return {
    ok: out.every((x) => x.ok),
    resolution: `${width}x${height}`,
    totalMs: Math.round(performance.now() - t0),
    peakRssMb: Math.round(usage.maxRSS / 1024),
    positions: out,
  };
}

/** Cancel-aware resource cleanup: stop children, clear timers, and report what failed to stop.
 * @param {{ children?: any[], timers?: any[], close?: (() => any)[] }} [resources]
 */
export async function cleanupResources({ children = [], timers = [], close = [] } = {}) {
  const failed = [];
  for (const child of children) {
    try { if (child && !child.killed) child.kill(); } catch (e) { failed.push(`child: ${errText(e)}`); }
  }
  for (const timer of timers) { try { clearTimeout(timer); clearInterval(timer); } catch (e) { failed.push(`timer: ${errText(e)}`); } }
  for (const fn of close) { try { await fn(); } catch (e) { failed.push(`close: ${errText(e)}`); } }
  return { ok: failed.length === 0, failed };
}
