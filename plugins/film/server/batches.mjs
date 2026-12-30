// @ts-check
/**
 * Batches of exports, one export per project, saved as a whole before any of them starts.
 *
 * The queue itself stays the one export engine of the film plugin (exports.mjs: one export running at a time, each
 * resumable through render-resume). This module is the book that decides which exports are still to be made: it saves
 * the whole batch first (`exports-queue.json`, under the app's user data folder), then hands its waiting tasks to the
 * engine one at a time, and records how each ended. A stopped app comes back to the same book: waiting tasks go on,
 * interrupted ones are submitted again to the same folder under the same settings (the render keeps its finished
 * chunks), finished ones are not made twice, and a file that was written just before a crash is recognised by its
 * content. A cancelled task never comes back on its own.
 *
 * Tasks are never run twice for the same content: a task whose fingerprint (the film, the media it uses, its editor
 * settings and the export's effective settings) matches a delivery already made is marked `exists`, unless the
 * delivered file is gone or changed. The delivered file's SHA-256 is kept with it.
 */
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, statSync } from 'node:fs';
import { copyFile, mkdir, open, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { editorHomeDir } from 'bobbyfilm/kernel/locations';
import { FILM_FILE, readFilmFile } from '../lib/film-doc.mjs';
import { readProjectSettings, PROJECT_SETTINGS_FILE } from './project-settings.mjs';
import { filmClosure, folderView } from './closure.mjs';

const QUEUE_VERSION = 1;
/** A fingerprint made before this version cannot say what a delivery of today depends on; never reuse on it. */
const FINGERPRINT_VERSION = 2;
const FINGERPRINT_PREFIX = `v${FINGERPRINT_VERSION}:`;
const UNVERIFIABLE_PREFIX = `v${FINGERPRINT_VERSION}-unverified:`;
/** What a batch keeps of finished tasks that are not its own (for skipping what was already delivered). */
const KEPT_BATCHES = 40;
const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
/** Peak bytes written, beside the delivery, on each volume it touches (render chunks on the project's, parts in temp). */
const CHUNK_SHARE = 0.5;
/** The delivery's own share: the file that is kept. */
const OUT_SHARE = 1.15;
/** Margin over the estimated peak: 10 % of it, at least 256 MiB. */
const MARGIN_MIN = 256 * MiB;
const MARGIN_SHARE = 0.1;
/** The app's own warning line for a nearly full disk: 5 % of the volume, between 5 GB and 20 GB. */
export function warningLineBytes(/** @type {any} */ totalBytes) {
  return Math.min(20 * GiB, Math.max(5 * GiB, totalBytes * 0.05));
}
const FPS_DEFAULT = 30;

/** Where the queue is kept: the desktop app's user data folder when it says so, else Editor's home. */
export function batchQueuePath() {
  return join(process.env.BOBBYFILM_USER_DATA || editorHomeDir(), 'exports-queue.json');
}

/** @param {string | Buffer} data */
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** @param {string} file */
async function sha256File(file) {
  const { createReadStream } = await import('node:fs');
  const h = createHash('sha256');
  await new Promise((/** @type {(value?: any) => void} */ done, /** @type {(e: unknown) => void} */ fail) => {
    const s = createReadStream(file);
    s.on('data', (c) => h.update(c));
    s.on('error', fail);
    s.on('end', () => done());
  });
  return h.digest('hex');
}

/** The frame rate the editor counts a project in: its setting, else its clips' frame-cut mark, else 30. @param {string} text @param {number | undefined} setting */
function fpsOfFilm(text, setting) {
  const known = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 120;
  if (known(setting)) return /** @type {number} */ (setting);
  const m = /data-bobbyfilm-frame-cut\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/.exec(text);
  const marked = m ? Number(m[1]) : NaN;
  return known(marked) ? marked : FPS_DEFAULT;
}

/** How long the film plays, in seconds, from its clips' places; at least 5. @param {string} text */
function durationOfFilm(text) {
  try {
    const read = readFilmFile(text);
    const value = /** @type {any} */ (read.value);
    if (!value) return 30;
    let end = 0;
    for (const track of value.tracks ?? []) {
      if (track?.hidden) continue;
      for (const clip of track?.clips ?? []) {
        const at = Number(clip?.at ?? 0) || 0;
        let len = 10;
        if (Array.isArray(clip?.time) && clip.time.length >= 2 && Number.isFinite(clip.time[1]) && Number.isFinite(clip.time[0])) len = Math.max(0, clip.time[1] - clip.time[0]);
        else if (Number.isFinite(clip?.dur)) len = Number(clip.dur);
        if (len > 0) end = Math.max(end, at + len);
      }
    }
    return Math.max(5, end);
  } catch { return 30; }
}

/** The delivery's estimated size, in bytes: the encoder's own bit budget for the frame size, rate and quality. @param {{ ask: any, durationSec: number }} task */
export function estimateDelivery(task) {
  const ask = task.ask;
  const shortEdge = ask.shortEdge === 720 ? 720 : 1080;
  // 16:9 delivery, as `frame: 'native'` on a 1920×1080 stage lands
  const w = Math.round(shortEdge * 16 / 9 / 2) * 2;
  const h = shortEdge;
  const fps = Number(ask.fps) >= 1 && Number(ask.fps) <= 120 ? Number(ask.fps) : FPS_DEFAULT;
  const bpp = ask.quality === 'standard' ? 0.07 : 0.11;
  const bits = Math.min(120e6, Math.max(2e6, w * h * fps * bpp));
  const seconds = Math.max(1, task.durationSec || 5);
  return Math.min(120 * 1024 ** 3, Math.round((bits / 8) * seconds * OUT_SHARE));
}

const ROOT_OF = (/** @type {string} */ dir) => parse(resolve(dir)).root;

/**
 * Free space of the volume that holds (or would hold) `dir`, from the nearest folder that exists.
 * @param {string} dir @returns {Promise<{ ok: true, volume: string, totalBytes: number, freeBytes: number } | { ok: false, volume: string }>}
 */
export async function freeSpaceOf(dir) {
  let here = resolve(dir);
  while (!existsSync(here)) { const up = dirname(here); if (up === here) break; here = up; }
  try {
    const st = await statfs(here);
    const totalBytes = Number(st.blocks) * Number(st.bsize);
    const freeBytes = Number(st.bavail) * Number(st.bsize);
    if (!Number.isFinite(totalBytes) || !Number.isFinite(freeBytes) || totalBytes <= 0) return { ok: false, volume: ROOT_OF(dir) };
    return { ok: true, volume: ROOT_OF(dir), totalBytes, freeBytes };
  } catch { return { ok: false, volume: ROOT_OF(dir) }; }
}

/**
 * Whether there is room for this task: the delivery on its own volume, the render chunks on the project's, temp parts in
 * the temp folder (a volume used twice counts once, with both shares added).
 * @param {{ folder: string, projectPath: string, estimateBytes: number }} where
 * @param {(dir: string) => Promise<any>} [space]
 */
export async function checkSpace(where, space = freeSpaceOf) {
  /** @type {Map<string, { volume: string, needBytes: number, dir: string }>} */
  const byVolume = new Map();
  const need = (/** @type {string} */ dir, /** @type {number} */ bytes) => {
    const volume = ROOT_OF(dir);
    const held = byVolume.get(volume);
    if (held) held.needBytes += bytes;
    else byVolume.set(volume, { volume, needBytes: bytes, dir });
  };
  need(where.folder, where.estimateBytes);
  need(join(where.projectPath, '.bobbyfilm', 'cache'), Math.round(where.estimateBytes * CHUNK_SHARE));
  need(tmpdir(), Math.round(where.estimateBytes * CHUNK_SHARE));
  /** @type {{ volume: string, state: 'ok' | 'warn' | 'short' | 'unknown', needBytes: number, freeBytes?: number, totalBytes?: number, thresholdBytes?: number, marginBytes?: number, shortBytes?: number, dir: string }[]} */
  const volumes = [];
  for (const v of byVolume.values()) {
    const read = await space(v.dir).catch(() => ({ ok: false, volume: v.volume }));
    if (!read?.ok) { volumes.push({ volume: v.volume, state: 'unknown', needBytes: v.needBytes, dir: v.dir }); continue; }
    const threshold = warningLineBytes(read.totalBytes);
    const margin = Math.max(MARGIN_MIN, Math.round(v.needBytes * MARGIN_SHARE));
    const short = v.needBytes + margin - read.freeBytes;
    const state = short > 0 ? 'short' : (read.freeBytes - v.needBytes < threshold ? 'warn' : 'ok');
    volumes.push({ volume: v.volume, state, needBytes: v.needBytes, freeBytes: read.freeBytes, totalBytes: read.totalBytes, thresholdBytes: threshold, marginBytes: margin, shortBytes: Math.max(0, short), dir: v.dir });
  }
  const blocked = volumes.find((v) => v.state === 'short' || v.state === 'unknown');
  return { ok: !blocked, volumes };
}

/** Whether a file looks like a whole delivery: there, not empty. @param {string} file */
async function defaultProbe(file) {
  try {
    const st = await stat(file);
    return st.isFile() && st.size > 0;
  } catch { return false; }
}

/** @typedef {'waiting' | 'running' | 'done' | 'exists' | 'failed' | 'cancelled' | 'blocked' | 'unverified'} TaskStatus */

/**
 * @typedef {{
 *   taskId: string, project: { id: string, name: string, path: string },
 *   ask: Record<string, any>, filmRev: string, fingerprint: string, fps: number, durationSec: number, estimateBytes: number,
 *   status: TaskStatus, reason: Record<string, any> | null, error: string | null, lastError: string | null, cancelIntent?: boolean,
 *   attempt: { attemptId: string, jobId: string | null, startedAt: number, endedAt: number | null, outcome?: string | null, error?: string, taskId?: string, fingerprint?: string, targetPath?: string, sha256?: string, bytes?: number } | null,
 *   attempts: { attemptId: string, jobId: string | null, startedAt: number, endedAt: number | null, outcome?: string | null, error?: string, taskId?: string, fingerprint?: string, targetPath?: string, sha256?: string, bytes?: number }[],
 *   targetPath: string | null, outputs: string[], target: { path: string, bytes: number, sha256: string } | null, bytes: number | null,
 *   queuedAt: number, startedAt: number | null, finishedAt: number | null, elapsedMs: number,
 * }} BatchTask */

/** @typedef {{ id: string, createdAt: number, updatedAt: number, folder: string, preset: string, label: string, signature: string, tasks: BatchTask[] }} Batch */

/**
 * @param {{
 *   exports: { submit: Function, cancel: Function },
 *   projectOf: (id: string) => Promise<{ id: string, name: string, path: string } | null>,
 *   queuePath?: string,
 *   space?: (dir: string) => Promise<any>,
 *   hashFile?: (file: string) => Promise<string>,
 *   probeFile?: (file: string) => Promise<boolean>,
 *   now?: () => number,
 *   log?: (line: string) => void,
 * }} options
 */
export function createBatches({ exports, projectOf, queuePath = batchQueuePath(), space = freeSpaceOf, hashFile = sha256File, probeFile = defaultProbe, now = () => Date.now(), log = () => {} }) {
  /** @type {{ version: number, batches: Batch[] }} */
  let state = load();
  let readyPromise = null;
  let dispatching = false;
  /** @type {Promise<void>} */
  let chain = Promise.resolve();
  /** writes of the queue file, one after another (apart from the dispatch chain: a dispatch waits on its own writes) */
  let writes = Promise.resolve();
  /** @type {string | null} once the queue could not be saved: nothing new starts until it can again */
  let saveProblem = null;
  let closing = false;
  /** @type {Set<Promise<void>>} settles in flight (they hash files asynchronously) */
  const settling = new Set();
  /** @type {Map<string, string>} job id → task id */
  const byJob = new Map();
  /** @type {Map<string, string>} task id → batch id */
  const batchOfTask = new Map();
  for (const b of state.batches) for (const t of b.tasks) batchOfTask.set(t.taskId, b.id);
  // ── the queue file: single writer, atomic replacement, last good copy kept ──────────────────────────────

  /** @param {any} a */
  function normalizedAttempt(a) {
    return {
      attemptId: String(a.attemptId ?? ''), jobId: a.jobId ?? null,
      startedAt: Number(a.startedAt) || 0, endedAt: a.endedAt ?? null, outcome: a.outcome ?? null,
      ...(a.error ? { error: String(a.error) } : {}),
      /* the proof that ties an attempt to one exact delivery, kept across a restart */
      ...(a.taskId ? { taskId: String(a.taskId) } : {}),
      ...(a.fingerprint ? { fingerprint: String(a.fingerprint) } : {}),
      ...(a.targetPath ? { targetPath: String(a.targetPath) } : {}),
      ...(a.sha256 ? { sha256: String(a.sha256) } : {}),
      ...(typeof a.bytes === 'number' ? { bytes: a.bytes } : {}),
    };
  }

  function load() {
    const main = queuePath;
    for (const candidate of [main, main + '.bak']) {
      let text;
      try { text = readFileSync(candidate, 'utf8'); } catch { continue; }
      try {
        const data = JSON.parse(text);
        if (!data || data.version !== QUEUE_VERSION || !Array.isArray(data.batches)) throw new Error('not a queue file');
        if (candidate !== main) {
          /* the main file was unreadable or missing: the last good copy takes its place */
          copyFileSync(candidate, main);
          log('batches: the queue file was unreadable; restored the last good copy');
        }
        return normalize(data);
      } catch (e) {
        log(`batches: ${candidate} could not be read: ${/** @type {Error} */ (e).message}`);
      }
    }
    if (existsSync(main)) {
      const kept = `${main}.corrupt-${now()}`;
      try { renameSync(main, kept); log(`batches: kept the unreadable queue beside as ${kept}; starting with no batches`); }
      catch { log('batches: the queue file is unreadable and could not be moved aside'); }
    }
    return { version: QUEUE_VERSION, batches: [] };
  }

  /** @param {any} data */
  function normalize(data) {
    /** @type {Batch[]} */
    const batches = [];
    for (const b of data.batches) {
      if (!b || typeof b.id !== 'string' || !Array.isArray(b.tasks)) continue;
      /** @type {Batch} */
      const batch = {
        id: b.id,
        createdAt: Number(b.createdAt) || now(),
        updatedAt: Number(b.updatedAt) || now(),
        folder: typeof b.folder === 'string' ? b.folder : '',
        preset: typeof b.preset === 'string' ? b.preset : 'hd',
        label: typeof b.label === 'string' ? b.label : '',
        signature: typeof b.signature === 'string' ? b.signature : '',
        tasks: [],
      };
      for (const t of b.tasks) {
        if (!t || typeof t.taskId !== 'string' || !t.project || typeof t.project.id !== 'string') continue;
        const status = ['waiting', 'running', 'done', 'exists', 'failed', 'cancelled', 'blocked', 'unverified'].includes(t.status) ? t.status : 'waiting';
        /** @type {BatchTask} */
        const task = {
          taskId: t.taskId,
          project: { id: String(t.project.id), name: String(t.project.name ?? ''), path: String(t.project.path ?? '') },
          ask: t.ask && typeof t.ask === 'object' ? t.ask : {},
          filmRev: String(t.filmRev ?? ''),
          fingerprint: String(t.fingerprint ?? ''),
          fps: Number(t.fps) || FPS_DEFAULT,
          durationSec: Number(t.durationSec) || 30,
          estimateBytes: Number(t.estimateBytes) || 0,
          status,
          reason: t.reason && typeof t.reason === 'object' ? t.reason : null,
          error: typeof t.error === 'string' ? t.error : null,
          lastError: typeof t.lastError === 'string' ? t.lastError : null,
          ...(t.cancelIntent ? { cancelIntent: true } : {}),
          attempt: t.attempt && typeof t.attempt === 'object' ? normalizedAttempt(t.attempt) : null,
          attempts: Array.isArray(t.attempts) ? t.attempts.filter((/** @type {any} */ a) => a && typeof a === 'object').map(normalizedAttempt) : [],
          targetPath: typeof t.targetPath === 'string' ? t.targetPath : null,
          outputs: Array.isArray(t.outputs) ? t.outputs.filter((/** @type {unknown} */ f) => typeof f === 'string') : [],
          target: t.target && typeof t.target.path === 'string' ? { path: t.target.path, bytes: Number(t.target.bytes) || 0, sha256: String(t.target.sha256 ?? '') } : null,
          bytes: typeof t.bytes === 'number' ? t.bytes : null,
          queuedAt: Number(t.queuedAt) || now(),
          startedAt: typeof t.startedAt === 'number' ? t.startedAt : null,
          finishedAt: typeof t.finishedAt === 'number' ? t.finishedAt : null,
          elapsedMs: Number(t.elapsedMs) || 0,
        };
        if (task.status === 'running') {
          /* a task recorded as running while the app is gone was interrupted, never cancelled */
          if (task.attempt) { task.attempt.outcome = 'interrupted'; task.attempt.endedAt ??= now(); }
          task.status = 'waiting';
          task.attempt = null;
          task.startedAt = null;
        }
        batch.tasks.push(task);
      }
      batches.push(batch);
    }
    return { version: QUEUE_VERSION, batches };
  }

  /** Save the queue as it is now. Rejects when it could not be saved reliably (the caller does not start new work then). */
  async function save() {
    state.batches.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const text = JSON.stringify(state, null, 1);
    const dir = dirname(queuePath);
    await mkdir(dir, { recursive: true });
    const tmp = `${queuePath}.tmp`;
    const fh = await open(tmp, 'w');
    try { await fh.writeFile(text, 'utf8'); await fh.sync(); } finally { await fh.close(); }
    if (existsSync(queuePath)) await copyFile(queuePath, `${queuePath}.bak`).catch(() => {});
    let lastError;
    for (let tries = 0; tries < 5; tries++) {
      try { await rename(tmp, queuePath); return; } catch (e) { lastError = e; await new Promise((r) => setTimeout(r, 30)); }
    }
    await rm(tmp, { force: true }).catch(() => {});
    throw lastError;
  }

  /** Writes one after the other, in the order asked. The state saved is the state at the time of asking. */
  function persist() {
    const run = writes.then(() => save());
    writes = run.catch(() => {});
    return run;
  }

  // ── what a task is and whether it is already delivered ──────────────────────────────────────────────────

  /** The effective settings of an export request as a stable string. @param {Record<string, any>} ask */
  function paramsOf(ask) {
    const keys = ['kind', 'codec', 'frame', 'fill', 'shortEdge', 'fps', 'quality', 'audio', 'name', 'range', 'loudness', 'samples', 'shutter'];
    /** @type {Record<string, any>} */
    const o = {};
    for (const k of keys) if (ask[k] !== undefined) o[k] = ask[k];
    return JSON.stringify(o);
  }

  /**
   * The film and everything a delivery of it depends on: the full closure (nested pages, styles, fonts, scripts,
   * media and sidecars) rather than only the files named in the top-level film. Each dependency is identified by
   * its content, not just its path, size and mtime: a change inside a nested stylesheet or a same-size media
   * replacement must make the next batch render again. Older fingerprints have no version and are never reused.
   * @param {string} root @param {string} text @param {Record<string, any>} ask
   */
  async function fingerprintOf(root, text, ask, /** @type {any} */ exclude = []) {
    const settingsText = await readFile(join(root, PROJECT_SETTINGS_FILE), 'utf8').catch(() => '');
    /** @type {[string, number, string][]} stable relative path, size, content digest */
    const media = [];
    let complete = true;
    const closure = await filmClosure(folderView(root)).catch(() => null);
    if (!closure) return `${UNVERIFIABLE_PREFIX}${sha256(JSON.stringify({ film: sha256(text), settings: sha256(settingsText), params: paramsOf(ask), reason: 'closure-failed' }))}`;
    /* The queue file lives in the app's user data, but a test or a self-contained project may put it inside the
       project: its own writes would then change the film's fingerprint. Deliveries written into the project must
       not look like a source change either. Neither is part of what the film plays. */
    /* Only concrete queue/output files are excluded. An output folder that *is* the project folder cannot be
       excluded as a directory: the film's nested CSS and media live there and must take part in the fingerprint. */
    const rootAbs = resolve(root);
    const skipDirs = /** @type {string[]} */ (exclude.filter(Boolean)).map((/** @type {string} */ p) => resolve(p)).filter((/** @type {string} */ p) => p !== rootAbs);
    const excluded = (/** @type {string} */ rel) => {
      const abs = resolve(root, rel);
      return skipDirs.some((/** @type {string} */ p) => abs === p || abs.startsWith(p + '/') || abs.startsWith(p + '\\'));
    };
    /* `filmClosure` returns path → size; sort by path so unrelated folder listings cannot change the digest */
    const paths = [...closure.keys()].filter((rel) => !excluded(rel)).sort();
    for (const rel of paths) {
      const size = closure.get(rel);
      if (typeof size !== 'number' || size < 0) { complete = false; continue; }
      const abs = join(root, rel);
      let st;
      try { st = statSync(abs); } catch { complete = false; media.push([rel, size, '']); continue; }
      if (!st.isFile()) { complete = false; continue; }
      /* Always hash the bytes. Size and mtime are not identity: a same-size file written within the same
         timestamp tick (or restored with its old stamp) must still be seen as a change. */
      let content = '';
      try { content = await hashFile(abs); }
      catch { content = ''; complete = false; }
      media.push([rel, size, content]);
    }
    const body = sha256(JSON.stringify({ film: sha256(text), settings: sha256(settingsText), params: paramsOf(ask), media }));
    /* a dynamic external dependency cannot be verified from this folder: never auto-reuse a delivery of it */
    return `${complete ? FINGERPRINT_PREFIX : UNVERIFIABLE_PREFIX}${body}`;
  }

  /** Whether this task's fingerprint can be the basis for reusing an earlier delivery. @param {BatchTask} task */
  function reusable(task) {
    return typeof task.fingerprint === 'string' && task.fingerprint.startsWith(FINGERPRINT_PREFIX);
  }

  /** @param {string} root @param {string} text @param {number} settingFps */
  function describe(root, text, settingFps) {
    const fps = fpsOfFilm(text, settingFps);
    return { rev: sha256(text), fps, durationSec: durationOfFilm(text) };
  }

  /** A file already delivered for this exact content and settings in the same destination folder, still whole on disk.
   *  A delivery in some other folder cannot be reused: the person asked for the file in *this* folder. */
  async function deliveredFor(/** @type {any} */ task, /** @type {any} */ folder) {
    if (!reusable(task)) return null;
    const want = folder ? resolve(folder) : null;
    for (const b of state.batches) {
      if (want && resolve(b.folder ?? '') !== want) continue;
      for (const other of b.tasks) {
        if (other === task) continue;
        if (other.fingerprint !== task.fingerprint) continue;
        if (!other.target || other.status !== 'done' && other.status !== 'exists') continue;
        const cand = other.target;
        /* A receipt recorded before the folder check could point into another folder: never reuse it here. */
        if (want && !resolve(cand.path).toLowerCase().startsWith(want.toLowerCase() + sep)) continue;
        let st;
        try { st = await stat(cand.path); } catch { continue; }
        if (!st.isFile() || st.size !== cand.bytes || st.size <= 0) continue;
        let digest;
        try { digest = await hashFile(cand.path); } catch { continue; }
        if (digest !== cand.sha256) continue;
        return cand;
      }
    }
    return null;
  }

  // ── tasks going through the engine ───────────────────────────────────────────────────────────────────────

  /** @param {BatchTask} task @param {Record<string, any>} reason */
  async function block(task, reason) {
    task.status = 'blocked';
    task.reason = reason;
    task.attempt = null;
    task.startedAt = null;
    await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
  }

  /** @param {BatchTask} task @param {string} message */
  async function fail(task, message) {
    const attempt = task.attempt;
    if (attempt) { attempt.endedAt = now(); attempt.outcome = 'failed'; attempt.error = message; task.elapsedMs += Math.max(0, attempt.endedAt - attempt.startedAt); }
    task.status = 'failed';
    task.error = message;
    task.lastError = message;
    task.finishedAt = now();
    task.attempt = null;
    task.startedAt = null;
    await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
  }

  /** The next waiting task, oldest batch first, in its own order. */
  function nextWaiting() {
    const ordered = [...state.batches].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    for (const batch of ordered) for (const task of batch.tasks) if (task.status === 'waiting' && !task.cancelIntent) return { batch, task };
    return null;
  }

  function schedule() {
    chain = chain.then(() => pump()).catch((e) => { log(`batches: dispatch stopped: ${/** @type {Error} */ (e)?.message ?? e}`); });
    return chain;
  }

  async function pump() {
    if (dispatching) return;
    dispatching = true;
    try {
      for (;;) {
        if (saveProblem || closing) return;
        const pick = nextWaiting();
        if (!pick) return;
        const { batch, task } = pick;
        const project = await projectOf(task.project.id).catch(() => null);
        if (!project) { await block(task, { code: 'project-missing', name: task.project.name }); continue; }
        task.project.path = project.path;
        task.project.name = project.name;
        const text = await readFile(join(project.path, FILM_FILE), 'utf8').catch(() => null);
        if (text === null) { await block(task, { code: 'no-film', name: project.name }); continue; }
        const settings = await readProjectSettings(project.path).catch(() => ({}));
        const info = describe(project.path, text, /** @type {any} */ (settings).fps);
        if (info.rev !== task.filmRev) { await block(task, { code: 'source-changed', queuedRev: task.filmRev, currentRev: info.rev, name: project.name }); continue; }
        const fingerprint = await fingerprintOf(project.path, text, task.ask, [queuePath, batch.folder]);
        if (fingerprint !== task.fingerprint) { await block(task, { code: 'media-changed', name: project.name }); continue; }
        const delivered = await deliveredFor(task, batch.folder);
        if (delivered) {
          task.status = 'exists';
          task.target = delivered;
          task.outputs = [delivered.path];
          task.bytes = delivered.bytes;
          task.reason = { code: 'already-delivered' };
          task.error = null;
          task.finishedAt = now();
          task.attempt = null;
          task.startedAt = null;
          await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
          continue;
        }
        const room = await checkSpace({ folder: batch.folder, projectPath: project.path, estimateBytes: task.estimateBytes }, space);
        /* space probing is asynchronous: a cancel can be saved while it was in flight. The cancel wins. */
        if (task.cancelIntent || /** @type {string} */ (task.status) === 'cancelled') {
          task.status = 'cancelled';
          task.attempt = null;
          task.startedAt = null;
          task.reason = { code: 'cancelled-during-space' };
          await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
          continue;
        }
        if (!room.ok) {
          const bad = room.volumes.find((v) => v.state === 'short' || v.state === 'unknown');
          await block(task, { ...bad, code: bad?.state === 'unknown' ? 'space-unknown' : 'low-space', folder: batch.folder, estimateBytes: task.estimateBytes });
          continue;
        }
        /* start the attempt: recorded before the engine is asked, so a crash leaves proof it was in flight */
        const attempt = { attemptId: `a-${randomBytes(4).toString('hex')}`, jobId: null, startedAt: now(), endedAt: null, outcome: null };
        task.status = 'running';
        task.attempt = attempt;
        task.attempts.push(attempt);
        task.startedAt = attempt.startedAt;
        task.error = null;
        task.reason = null;
        try {
          await persist();
        } catch (e) {
          saveProblem = String(/** @type {Error} */ (e)?.message ?? e);
          task.status = 'waiting';
          task.attempt = null;
          task.attempts.pop();
          task.startedAt = null;
          task.reason = { code: 'queue-save-failed', message: saveProblem };
          return;
        }
        /* last check before handing the job over: a cancel saved while the attempt was being written wins */
        if (task.cancelIntent || /** @type {string} */ (task.status) === 'cancelled') {
          task.status = 'cancelled';
          task.attempt = null;
          task.attempts.pop();
          task.startedAt = null;
          task.reason = { code: 'cancelled-before-submit' };
          await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
          continue;
        }
        let job;
        try {
          /* the film was read and checked above: hand that exact text to the engine, so an edit after the job
             was admitted cannot change which version renders */
          const submitted = await exports.submit(project, { jobs: [task.ask], folder: batch.folder, filmText: text }, {}, { single: true });
          job = Array.isArray(submitted) ? submitted[0] : submitted?.export ?? submitted;
        } catch (e) {
          await fail(task, /** @type {Error} */ (e)?.message ?? String(e));
          continue;
        }
        if (!job || typeof job.id !== 'string') { await fail(task, 'the export engine did not take the task'); continue; }
        attempt.jobId = job.id;
        byJob.set(job.id, task.taskId);
        await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
        /* how it ends comes from the engine's onChange (jobChanged), never from the snapshot submit returned */
        return;
      }
    } finally { dispatching = false; }
  }

  /** The engine said how a job ended. Called from its onChange as well as right after submission. @param {BatchTask} task @param {any} job */
  async function settle(task, job) {
    if (task.status !== 'running' || !task.attempt || task.attempt.jobId !== job.id) return;
    const attempt = task.attempt;
    if (byJob.get(job.id) === task.taskId) byJob.delete(job.id);
    const endedAt = job.finishedAt ?? now();
    attempt.endedAt = endedAt;
    const elapsed = Math.max(0, endedAt - attempt.startedAt);
    task.elapsedMs += elapsed;
    if (job.status === 'done') {
      const outputs = Array.isArray(job.outputs) ? job.outputs.filter((/** @type {unknown} */ f) => typeof f === 'string') : [];
      const path = outputs[0] ?? job.targetPath ?? task.targetPath ?? null;
      /** @type {{ path: string, bytes: number, sha256: string } | null} */
      let target = null;
      if (path) {
        try {
          const st = await stat(path);
          if (st.isFile() && st.size > 0) {
            const sha = await hashFile(path);
            if (sha && (await probeFile(path).catch(() => false))) target = { path, bytes: st.size, sha256: sha };
          }
        } catch { /* an export that says done has its file; if it vanished, its absence is not a delivery */ }
      }
      /* a cancel that was saved before this late result wins: the file is kept, but never marked done */
      if (task.cancelIntent) {
        attempt.outcome = 'cancelled';
        task.status = 'cancelled';
        task.finishedAt = attempt.endedAt;
        task.reason = { code: 'cancelled-late-file', file: path };
        task.attempt = null;
        task.startedAt = null;
        await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
        schedule();
        return;
      }
      attempt.outcome = 'done';
      if (target) {
        /* the receipt of this attempt: what recovery checks a found file against */
        attempt.taskId = task.taskId;
        attempt.fingerprint = task.fingerprint;
        attempt.targetPath = target.path;
        attempt.sha256 = target.sha256;
        attempt.bytes = target.bytes;
      }
      if (!target) {
        task.status = 'failed';
        task.error = `The export reported done but its file is not on disk: ${path ?? '(no path)'}`;
        task.lastError = task.error;
        attempt.outcome = 'failed';
        attempt.error = task.error;
        task.finishedAt = attempt.endedAt;
      } else {
        task.status = 'done';
        task.outputs = outputs.length ? outputs : [target.path];
        task.target = target;
        task.bytes = target.bytes;
        task.error = null;
        task.reason = null;
        task.finishedAt = attempt.endedAt;
      }
      task.attempt = null;
      task.startedAt = null;
    } else if (job.status === 'cancelled' && (job.stoppedBy === 'shutdown' || !task.cancelIntent)) {
      /* the app closing (or an engine-side cancel nobody asked for): the task is still to be done */
      attempt.outcome = task.cancelIntent ? 'cancelled' : 'interrupted';
      if (task.cancelIntent) {
        task.status = 'cancelled';
        task.finishedAt = attempt.endedAt;
        task.attempt = null;
        task.startedAt = null;
      } else {
        task.status = 'waiting';
        task.attempt = null;
        task.startedAt = null;
      }
    } else if (job.status === 'cancelled') {
      attempt.outcome = 'cancelled';
      task.status = 'cancelled';
      task.finishedAt = attempt.endedAt;
      task.attempt = null;
      task.startedAt = null;
    } else if (job.stoppedBy === 'shutdown') {
      attempt.outcome = 'interrupted';
      task.status = 'waiting';
      task.attempt = null;
      task.startedAt = null;
    } else if (job.diskFull) {
      /* the drive filled while writing: pause this item for a folder with room, never keep a half file as delivered */
      const batch = state.batches.find((b) => b.id === batchOfTask.get(task.taskId));
      attempt.outcome = 'failed';
      attempt.error = String(job.error ?? 'the disk is full');
      task.status = 'blocked';
      task.reason = { code: 'low-space', folder: batch?.folder ?? null, estimateBytes: task.estimateBytes, message: attempt.error };
      task.lastError = attempt.error;
      task.finishedAt = attempt.endedAt;
      task.attempt = null;
      task.startedAt = null;
    } else {
      attempt.outcome = 'failed';
      attempt.error = String(job.error ?? 'the export failed');
      task.status = 'failed';
      task.error = attempt.error;
      task.lastError = attempt.error;
      task.finishedAt = attempt.endedAt;
      task.attempt = null;
      task.startedAt = null;
    }
    await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
    schedule();
  }

  /** The engine changed a job (progress, its target, or its end). Synchronous; heavy work is queued. */
  function jobChanged(/** @type {any} */ job) {
    if (!job || typeof job.id !== 'string') return;
    const taskId = byJob.get(job.id);
    if (!taskId) return;
    const batch = state.batches.find((b) => b.id === batchOfTask.get(taskId));
    const task = batch?.tasks.find((t) => t.taskId === taskId);
    if (!task) return;
    if (typeof job.targetPath === 'string' && task.targetPath !== job.targetPath) {
      task.targetPath = job.targetPath;
      void persist().catch((e) => { saveProblem = String(e?.message ?? e); });
    }
    if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') {
      const run = settle(task, job).catch((e) => log(`batches: settle: ${/** @type {Error} */ (e)?.message ?? e}`)).finally(() => settling.delete(run));
      settling.add(run);
    }
  }

  // ── coming back: a finished file, or the same task again ────────────────────────────────────────────────

  /**
   * A file at the output path is only a delivery when the queue also holds the receipt of this very attempt:
   * the task id, attempt id, input fingerprint and target path it was made for, and a recorded digest. Text at
   * the path, a video from another task, or a file left by a cancelled task are not a delivery.
   * @param {BatchTask} task
   */
  function trustedReceipt(task) {
    /* The receipt must belong to the attempt this task is actually in, not to an older try that happened to
       use the same path: an old receipt plus a plausible file is not proof of this delivery. */
    const current = task.attempt;
    /* The receipt must be the *latest* attempt's, not an older try's: an old receipt for the same path plus a
       plausible file is not proof of this delivery. With a live pointer it must be that attempt; when the
       pointer was lost in a crash, the last saved attempt is the one that could have written the file. */
    const latest = task.attempts.at(-1);
    const a = task.attempts.find((x) => x.outcome === 'done'
      && (current ? x.attemptId === current.attemptId : latest && x.attemptId === latest.attemptId));
    if (!a || !task.fingerprint || !task.targetPath) return false;
    const recorded = /** @type {any} */ (a);
    return recorded.taskId === task.taskId
      && recorded.fingerprint === task.fingerprint
      && recorded.targetPath === task.targetPath && typeof recorded.sha256 === 'string' && recorded.sha256.length > 0;
  }

  async function recover() {
    let changed = false;
    for (const batch of state.batches) {
      for (const task of batch.tasks) {
        if (task.status !== 'waiting') continue;
        /* A saved cancel intent is decisive and is handled FIRST: whether or not an output path was ever
           recorded, and whether or not a file appeared there, a cancelled task stays cancelled. */
        if (task.cancelIntent) {
          task.status = 'cancelled';
          task.finishedAt = task.finishedAt ?? now();
          task.error = null;
          task.reason = { code: 'cancelled-late-file', ...(task.targetPath ? { file: task.targetPath } : {}) };
          changed = true;
          continue;
        }
        if (!task.targetPath) continue;
        const file = task.targetPath;
        const batchFolder = batch.folder ? resolve(batch.folder) : null;
        if (batchFolder && !resolve(file).toLowerCase().startsWith(batchFolder.toLowerCase() + sep)) continue;
        if (!existsSync(file)) continue;
        let st;
        try { st = await stat(file); } catch { continue; }
        if (!st.isFile() || st.size <= 0) continue;
        if (!(await probeFile(file).catch(() => false))) continue;
        const sha = await hashFile(file).catch(() => '');
        if (!sha) continue;
        if (!trustedReceipt(task)) {
          /* a file with no trustworthy receipt stays where it is and is shown for a person to check */
          task.status = 'unverified';
          task.reason = { code: 'found-file-unverified', file, bytes: st.size, sha256: sha, attempts: task.attempts.length };
          task.error = null;
          task.finishedAt = task.finishedAt ?? now();
          changed = true;
          continue;
        }
        const receipt = /** @type {any} */ (task.attempts.find((x) => x.outcome === 'done'));
        if (sha !== receipt.sha256 || st.size !== receipt.bytes) {
          task.status = 'failed';
          task.reason = null;
          task.error = 'the file at the output path is not the recorded delivery';
          task.finishedAt = task.finishedAt ?? now();
          changed = true;
          continue;
        }
        task.status = 'done';
        task.target = { path: file, bytes: st.size, sha256: sha };
        task.outputs = [file];
        task.bytes = st.size;
        task.finishedAt = task.finishedAt ?? now();
        task.error = null;
        task.reason = null;
        changed = true;
      }
    }
    if (changed) await persist().catch((e) => { saveProblem = String(e?.message ?? e); });
  }

  /** Loaded and recovered; call before the first read. */
  function ready() {
    readyPromise ??= (async () => {
      try { await recover(); } catch (e) { log(`batches: recovery: ${/** @type {Error} */ (e)?.message ?? e}`); }
      schedule();
    })();
    return readyPromise;
  }

  // ── the API the routes use ─────────────────────────────────────────────────────────────────────────────

  /** @param {string} id */
  function findBatch(id) {
    const batch = state.batches.find((b) => b.id === id);
    if (!batch) throw httpError(404, 'no such batch', 'no-batch');
    return batch;
  }

  /**
   * @param {{ batchId?: string, folder: string, preset?: string, label?: string, targets: { id: string, name?: string }[] }} body
   */
  async function createBatch(body) {
    await ready();
    const preset = body.preset === 'sd' || body.preset === 'default' ? body.preset : 'hd';
    const folder = typeof body.folder === 'string' && body.folder.trim() ? resolve(body.folder) : '';
    if (!folder || !/^([a-zA-Z]:[\\/]|[\\/]|\\\\)/.test(body.folder ?? '')) throw httpError(400, 'folder: an absolute folder is needed', 'bad-folder');
    const targets = Array.isArray(body.targets) ? body.targets : [];
    if (!targets.length || targets.length > 500) throw httpError(400, 'targets: 1 to 500 projects', 'bad-targets');
    const ids = targets.map((t) => String(t?.id ?? ''));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw httpError(400, 'targets: each project once', 'bad-targets');
    const signature = sha256(JSON.stringify({ preset, folder, ids }));
    const wantedId = typeof body.batchId === 'string' && body.batchId.trim() ? body.batchId.trim() : null;
    if (wantedId) {
      const had = state.batches.find((b) => b.id === wantedId);
      if (had) {
        if (had.signature === signature) return had;
        throw httpError(409, 'a batch with this id was already saved with other contents', 'batch-conflict');
      }
    }
    if (saveProblem) throw httpError(503, `the export queue cannot be saved: ${saveProblem}`, 'queue-unsaveable');
    /** @type {BatchTask[]} */
    const tasks = [];
    for (const target of targets) {
      const project = await projectOf(String(target?.id)).catch(() => null);
      if (!project) throw httpError(404, `project ${target?.id}: not found`, 'project-missing');
      const text = await readFile(join(project.path, FILM_FILE), 'utf8').catch(() => null);
      if (text === null) throw httpError(409, `"${project.name}" has no film yet: start one in the edit.`, 'no-film');
      const settings = await readProjectSettings(project.path).catch(() => ({}));
      const info = describe(project.path, text, /** @type {any} */ (settings).fps);
      const quality = preset === 'sd' ? 'standard' : 'high';
      const shortEdge = preset === 'sd' ? 720 : 1080;
      const ask = { kind: 'video', codec: 'h264', frame: 'native', fill: 'contain', shortEdge, fps: info.fps, quality, audio: true, label: typeof body.label === 'string' ? body.label : '', name: project.name };
      const fingerprint = await fingerprintOf(project.path, text, ask, [queuePath, folder]);
      const base = { ask, durationSec: info.durationSec };
      tasks.push({
        taskId: `t-${randomBytes(5).toString('hex')}`,
        project: { id: project.id, name: project.name, path: project.path },
        ask,
        filmRev: info.rev,
        fingerprint,
        fps: info.fps,
        durationSec: info.durationSec,
        estimateBytes: estimateDelivery(base),
        status: 'waiting',
        reason: null,
        error: null,
        lastError: null,
        attempt: null,
        attempts: [],
        targetPath: null,
        outputs: [],
        target: null,
        bytes: null,
        queuedAt: now(),
        startedAt: null,
        finishedAt: null,
        elapsedMs: 0,
      });
    }
    const createdAt = now();
    /** @type {Batch} */
    const batch = {
      id: wantedId ?? `b-${randomBytes(6).toString('hex')}`,
      createdAt,
      updatedAt: createdAt,
      folder,
      preset,
      label: typeof body.label === 'string' ? body.label : '',
      signature,
      tasks,
    };
    for (const task of batch.tasks) batchOfTask.set(task.taskId, batch.id);
    state.batches.push(batch);
    trim();
    try {
      await persist();
    } catch (e) {
      state.batches.pop();
      saveProblem = String(/** @type {Error} */ (e)?.message ?? e);
      throw httpError(503, `the export queue could not be saved, nothing was started: ${saveProblem}`, 'queue-unsaveable');
    }
    schedule();
    return batch;
  }

  function trim() {
    const ended = state.batches.filter((b) => b.tasks.every((t) => t.status !== 'waiting' && t.status !== 'running' && t.status !== 'blocked'));
    if (ended.length <= KEPT_BATCHES) return;
    const drop = new Set(ended.slice(0, ended.length - KEPT_BATCHES).map((b) => b.id));
    for (const b of state.batches) if (drop.has(b.id)) for (const t of b.tasks) batchOfTask.delete(t.taskId);
    state.batches = state.batches.filter((b) => !drop.has(b.id));
  }

  /** @param {string} batchId @param {string} taskId */
  function findTask(batchId, taskId) {
    const batch = findBatch(batchId);
    const task = batch.tasks.find((t) => t.taskId === taskId);
    if (!task) throw httpError(404, 'no such task in this batch', 'no-task');
    return { batch, task };
  }

  /** Retry the batch's failed tasks only (cancelled ones are not picked again). @param {string} batchId */
  async function retryFailed(batchId) {
    await ready();
    const batch = findBatch(batchId);
    let retried = 0;
    for (const task of batch.tasks) {
      if (task.status !== 'failed') continue;
      task.status = 'waiting';
      task.reason = null;
      task.finishedAt = null;
      retried++;
    }
    if (retried) { saveProblem = null; await persist(); schedule(); }
    return { retried, batch };
  }

  /** @param {string} batchId @param {string} taskId */
  async function retryTask(batchId, taskId) {
    await ready();
    const { batch, task } = findTask(batchId, taskId);
    if (task.status !== 'failed') throw httpError(409, 'only a failed task is retried here', 'not-failed');
    task.status = 'waiting';
    task.reason = null;
    task.finishedAt = null;
    saveProblem = null;
    await persist();
    schedule();
    return batch;
  }

  /** @param {string} batchId @param {string} taskId */
  async function cancelTask(batchId, taskId) {
    await ready();
    const { batch, task } = findTask(batchId, taskId);
    if (task.status === 'done' || task.status === 'exists' || task.status === 'cancelled') throw httpError(409, 'that task has already ended', 'ended');
    task.cancelIntent = true;
    if (task.status === 'waiting' || task.status === 'blocked' || task.status === 'failed') {
      task.status = 'cancelled';
      task.finishedAt = now();
      task.attempt = null;
      task.startedAt = null;
      await persist();
      return batch;
    }
    /* running: the wish is saved before the engine is told, so a crash in between cannot revive it */
    await persist();
    if (task.attempt?.jobId) {
      try { exports.cancel?.(task.attempt.jobId); } catch { /* already ended */ }
    }
    return batch;
  }

  /** The project changed since it was queued: export the new version to a new file. @param {string} batchId @param {string} taskId */
  async function rebaseTask(batchId, taskId) {
    await ready();
    const { batch, task } = findTask(batchId, taskId);
    if (task.status !== 'blocked' || !['source-changed', 'media-changed'].includes(task.reason?.code)) throw httpError(409, 'this task is not waiting for a changed project', 'not-changed');
    const project = await projectOf(task.project.id).catch(() => null);
    if (!project) throw httpError(404, 'the project is not there any more', 'project-missing');
    const text = await readFile(join(project.path, FILM_FILE), 'utf8').catch(() => null);
    if (text === null) throw httpError(409, 'the project has no film', 'no-film');
    const settings = await readProjectSettings(project.path).catch(() => ({}));
    const info = describe(project.path, text, /** @type {any} */ (settings).fps);
    task.project.path = project.path;
    task.project.name = project.name;
    task.filmRev = info.rev;
    task.fps = info.fps;
    task.durationSec = info.durationSec;
    task.ask = { ...task.ask, fps: info.fps, name: project.name };
    task.fingerprint = await fingerprintOf(project.path, text, task.ask, [queuePath, batch.folder]);
    task.estimateBytes = estimateDelivery({ ask: task.ask, durationSec: info.durationSec });
    task.status = 'waiting';
    task.reason = null;
    task.error = null;
    task.targetPath = null;
    task.target = null;
    saveProblem = null;
    await persist();
    schedule();
    return batch;
  }

  /** Try blocked tasks again (drive reconnected, folder changed). @param {string} batchId */
  async function retryBlocked(batchId) {
    await ready();
    const batch = findBatch(batchId);
    let released = 0;
    for (const task of batch.tasks) {
      if (task.status !== 'blocked') continue;
      task.status = 'waiting';
      task.reason = null;
      released++;
    }
    if (released) { saveProblem = null; await persist(); schedule(); }
    return { released, batch };
  }

  /** Another destination folder for what still waits here: a full drive is left for one with room. @param {string} batchId @param {string} folder */
  async function setFolder(batchId, folder) {
    await ready();
    const batch = findBatch(batchId);
    if (typeof folder !== 'string' || !/^([a-zA-Z]:[\\/]|[\\/]|\\\\)/.test(folder.trim())) throw httpError(400, 'folder: an absolute folder is needed', 'bad-folder');
    batch.folder = resolve(folder.trim());
    for (const task of batch.tasks) {
      if (task.status === 'blocked' && task.reason?.code === 'source-changed') continue;
      if (task.status === 'blocked') { task.status = 'waiting'; task.reason = null; }
    }
    saveProblem = null;
    await persist();
    schedule();
    return batch;
  }

  /** @param {string} id one batch's live state, as it is in memory (never the caller's copy) */
  function getBatch(/** @type {any} */ id) {
    return findBatch(id);
  }

  function listBatches() {
    return [...state.batches].sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Editor is closing: whatever the engine interrupted stays waiting for the next launch (never recorded as cancelled).
   * Awaited by the plugin's close(), after the engine's stopAll.
   */
  async function settleShutdown() {
    closing = true;
    await Promise.allSettled([...settling]);
    await writes.catch(() => {});
    await chain.catch(() => {});
    let changed = false;
    for (const batch of state.batches) {
      for (const task of batch.tasks) {
        if (task.status !== 'running') continue;
        if (task.attempt) {
          task.attempt.endedAt = task.attempt.endedAt ?? now();
          task.attempt.outcome = 'interrupted';
          task.elapsedMs += Math.max(0, task.attempt.endedAt - task.attempt.startedAt);
        }
        task.status = 'waiting';
        task.attempt = null;
        task.startedAt = null;
        changed = true;
      }
    }
    if (changed) await persist().catch((e) => log(`batches: shutdown save: ${/** @type {Error} */ (e)?.message ?? e}`));
  }

  return { ready, createBatch, getBatch, listBatches, retryFailed, retryTask, cancelTask, rebaseTask, retryBlocked, setFolder, jobChanged, schedule, settleShutdown, queuePath, get saveProblem() { return saveProblem; } };
}

/** @param {number} status @param {string} message @param {string} code */
function httpError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

/** @typedef {ReturnType<typeof createBatches>} Batches */
