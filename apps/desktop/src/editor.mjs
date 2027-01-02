/**
 * Runs Editor for the window (src/editor-process.mjs, in a utility process) and keeps it running.
 *
 * One Editor per machine: when `bobbyfilm open` already started one, it is asked to stop (`POST /api/quit`, after it
 * has written its history) and the app's takes its place, on the same port, so the address agents and bookmarks
 * know keeps working. When the port is held by something else, Editor takes any free one.
 *
 * Asked to stop only once nothing is being exported or made (`whenIdle`): either cut off is lost. While one runs, that
 * Editor says no; the window does not wait for it (an export can take many minutes) but starts its own on another
 * port, and the other one is asked again every few seconds until it has stopped. Its pages lose their Editor then;
 * the window, agents' `bobbyfilm` commands and run.json are the app's from the start.
 */
import { utilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeProxyVariables } from './environment.mjs';

const ENTRY = fileURLToPath(new URL('./editor-process.mjs', import.meta.url));
const QUIT_WAIT_MS = 10_000;
const START_WAIT_MS = 30_000;
const EXPORT_RETRY_MS = 5_000;

/** Credentials cross only the private utility-process channel, never Editor's HTTP API or renderer IPC. */
function readAccount(child, { fresh = false } = {}) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const finish = (error, account) => {
      clearTimeout(timer);
      child.removeListener('message', receive);
      child.removeListener('exit', exited);
      if (error) reject(error); else resolve(account);
    };
    const receive = (message) => {
      if (message?.type === 'account' && message.id === id) finish(message.error ? new Error(message.error) : null, message.account);
    };
    const exited = () => finish(new Error('Editor stopped while reading the BobbyFilm account.'));
    const timer = setTimeout(() => finish(new Error('Editor did not answer about the BobbyFilm account.')), 8000);
    child.on('message', receive);
    child.once('exit', exited);
    child.postMessage({ type: 'account:read', id, fresh });
  });
}

/** The Editor `bobbyfilm open` started, if it answers. */
async function advertised(home) {
  let run;
  try { run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')); } catch { return null; }
  try {
    const health = await (await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(1500) })).json();
    return health.product === 'bobbyfilm-editor' ? run : null;
  } catch { return null; }
}

/** Ask a Editor to stop once it is idle: 'exporting' when it says not now, else 'asked'. */
async function askToQuit(run) {
  const res = await fetch(`${run.origin}/api/quit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-editor-key': run.key },
    body: JSON.stringify({ whenIdle: true }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  return res?.status === 409 ? 'exporting' : 'asked';
}

/** Ask the machine's other Editor to stop, and wait until it has; while it exports, ask again later and go on. */
async function takeOver(home, log) {
  const run = await advertised(home);
  if (!run) return;
  if (await askToQuit(run) === 'exporting') {
    log(`the Editor at ${run.origin} is exporting: it is asked to stop once that is done; this one takes another port\n`);
    const again = () => setTimeout(async () => { if (await askToQuit(run) === 'exporting') again(); }, EXPORT_RETRY_MS);
    again();
    return;
  }
  const deadline = Date.now() + QUIT_WAIT_MS;
  while (Date.now() < deadline) {
    try { await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(500) }); } catch { return; }
    await new Promise((done) => setTimeout(done, 150));
  }
}

/** @typedef {() => Promise<{ path: string, dir: string | null }>} MediaReady */
/** @typedef {{ key?: string, vault?: string, creatorConfig?: NodeJS.ProcessEnv }} EditorSecrets */

/**
 * `secrets`: Editor's own key, its service keys' vault and the optional creator settings (editor-secrets.mjs),
 * told to it when it asks, over this private channel only.
 * @param {{ home: string, port: number, env: Record<string, string>, secrets?: EditorSecrets | null, getMedia?: MediaReady, cancelled?: () => boolean, onOpen: (url: string) => void,
 *           onBrowser: (state: { state: string, message?: string }) => void, onAsk?: AskHandler,
 *           onRelease?: (folder: string) => Promise<void> | void, log: (line: string) => void }} options
 * @returns {Promise<{ origin: string, pagesOrigin: string, key: string, child: Electron.UtilityProcess, readAccount: (options?: { fresh?: boolean }) => Promise<any> }>}
 */
function fork({ port, env, secrets = null, getMedia, cancelled, onOpen, onBrowser, onAsk, onRelease, log }) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(ENTRY, [], {
      serviceName: 'BobbyFilm Editor',
      env: { ...env, ...nodeProxyVariables(env), BOBBYFILM_EDITOR_PORT: String(port) },
      stdio: 'pipe',
    });
    child.stdout?.on('data', (d) => log(String(d)));
    child.stderr?.on('data', (d) => log(String(d)));
    let settled = false;
    // Keep the original Editor start budget separate from any slow runtime probes.
    let timer;
    const abort = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(error);
    };
    const runtime = Promise.resolve().then(getMedia);
    void runtime.then(() => {
      if (!settled) timer = setTimeout(() => abort(new Error('Editor did not start in time')), START_WAIT_MS);
    }, abort);
    /* Electron follows a fatal error with exit. The full V8 report can contain the environment. */
    child.on('error', (type, location) => log(`${new Date().toISOString()} Editor ${type} at ${location}\n`));
    child.on('message', (message) => {
      if (message?.type === 'ready' && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ origin: message.origin, pagesOrigin: message.pagesOrigin, key: message.key, child, readAccount: (options) => readAccount(child, options) });
      } else if (message?.type === 'failed' && !settled) {
        settled = true;
        clearTimeout(timer);
        reject(Object.assign(new Error(message.message), { code: message.code }));
      } else if (message?.type === 'secrets:read') {
        void runtime.then((media) => {
          if (cancelled?.()) return abort(new Error('Editor startup cancelled'));
          if (!settled) child.postMessage({ type: 'secrets', ...(secrets ?? {}), media });
        }).catch(abort);
      } else if (message?.type === 'open') onOpen(message.url);
      else if (message?.type === 'browser' || message?.type === 'ffmpeg') onBrowser(message);
      else if (message?.type === 'ask' || message?.type === 'ask-cancel') onAsk?.(message, (answer) => child.postMessage(answer));
      /* a folder about to be renamed: what the app runs in it stops first (editor-process.mjs release) */
      else if (message?.type === 'release') {
        void Promise.resolve(onRelease?.(String(message.folder ?? ''))).catch(() => {}).then(() => child.postMessage({ type: 'released', id: message.id }));
      }
    });
    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Editor stopped as it started (${code})`));
    });
  });
}

/**
 * A question Editor asks the person's agent (`{ type: 'ask', id, text }`, or `{ type: 'ask-cancel', id }` to stop
 * it), and how its answer goes back: `{ type: 'answer', id, text }` or `{ type: 'answer', id, error, code? }`; asked
 * with `stream`, each piece first as it comes, `{ type: 'answer-part', id, delta }`.
 * @typedef {{ agent: string, options: Record<string, string | number | boolean> }} WritingModel
 * @typedef {{ mimeType: string, data: string }} WritingImage
 * @typedef {(message: { type: 'ask' | 'ask-cancel', id: string, text?: string, model?: WritingModel, images?: WritingImage[], stream?: boolean }, reply: (answer: Record<string, unknown>) => void) => void} AskHandler
 */

/**
 * Start the window's Editor. `onExit` hears when it stops after it had started (a crash): `restart()` starts it again.
 * `onAsk` answers Editor's questions for the person's agent (editor-process.mjs askAgent). `onRelease` stops what the
 * app runs in a project folder about to be renamed (editor-process.mjs release).
 * @param {{ home: string, port: number, env: Record<string, string>, secrets?: EditorSecrets | null, getMedia?: MediaReady, cancelled?: () => boolean, onOpen: (url: string) => void,
 *           onBrowser: (state: { state: string, message?: string }) => void, onExit: (code: number) => void,
 *           onAsk?: AskHandler, onRelease?: (folder: string) => Promise<void> | void, log: (line: string) => void }} options
 */
export async function startWindowEditor(options) {
  await takeOver(options.home, options.log);
  let editor;
  try {
    editor = await fork(options);
  } catch (e) {
    if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
    options.log(`port ${options.port} is taken; Editor takes another\n`);
    editor = await fork({ ...options, port: 0 });
  }
  let quitting = false;
  editor.child.once('exit', (code) => { if (!quitting) options.onExit(code); });
  return {
    ...editor,
    /** Stop Editor: it writes its history first. */
    quit() {
      quitting = true;
      return new Promise((done) => {
        if (editor.child.pid == null) return done(undefined);
        const timer = setTimeout(() => { editor.child.kill(); done(undefined); }, QUIT_WAIT_MS);
        editor.child.once('exit', () => { clearTimeout(timer); done(undefined); });
        editor.child.postMessage({ type: 'quit' });
      });
    },
  };
}
