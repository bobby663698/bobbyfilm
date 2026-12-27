// @ts-check
/**
 * Editor's process: `bobbyfilm open` starts it in the background when none is running. It writes where it listens and
 * its launch key to ~/.bobbyfilm/run.json (readable by this user only), which is how the CLI finds it, and removes the
 * file when it stops.
 *
 * Started this way, the process is a small supervisor and Editor runs in a child of it (BOBBYFILM_EDITOR_WORKER): a
 * Editor that ends unexpectedly (a crash, the system ending it) is started again a second later, on the same port with
 * the same key, so the pages open on it reconnect by themselves. It is not started again when it stopped because it
 * was asked to (exit 0: replaced by a newer one, or quit), when another Editor has taken over the machine (run.json
 * names it), or after five ends within a minute (something a restart does not fix; editor.log says what).
 */
import { spawn } from 'node:child_process';
import { fstatSync, openSync, readFileSync } from 'node:fs';
import { devNull, setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/* fds 0–2 open before anything else is: a launcher that closed one (a detached shell, a service) would make every
   spawn of ffmpeg, ffprobe or git fail with EBADF from then on, while the page still says Editor is up */
for (const fd of [0, 1, 2]) {
  try { fstatSync(fd); } catch { openSync(devNull, fd === 0 ? 'r' : 'a'); }
}
/* below the person's own apps: an export or a poster never takes the computer from them, and what Editor starts
   (its browsers, ffmpeg) runs at this priority too */
try { setPriority(10); } catch { /* not allowed here: as it is */ }
/* each line of editor.log with its time */
for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
  const write = console[level].bind(console);
  console[level] = (...args) => write(new Date().toISOString(), ...args);
}

if (process.env.BOBBYFILM_EDITOR_WORKER !== '1') await supervise();

const { startEditor } = await import('./server.mjs');
const { closeBrowsers } = await import('../../src/browser.mjs');
const { recordProblem } = await import('../../src/problems.mjs');

/* A browser's pipe that breaks (Playwright then throws where nothing can catch it) ends only the work on that browser:
   every browser is closed, so a render waiting on one fails and says so, the next one starts a new browser, and Editor
   keeps serving. Anything else still ends the process, its state unknown. */
process.on('uncaughtException', (e) => {
  console.error('uncaught:', e);
  recordProblem({ area: 'editor', step: 'uncaught', what: String(e?.message ?? e) });
  /* what drew in them (the film's page frames) lets go of them as they disconnect */
  if (/playwright-core/.test(String(e?.stack ?? ''))) { void closeBrowsers(); return; }
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  console.error('unhandled rejection:', e);
  recordProblem({ area: 'editor', step: 'unhandled rejection', what: String(/** @type {any} */ (e)?.message ?? e) });
});

const given = process.env.BOBBYFILM_EDITOR_PORT;
const port = given != null && given !== '' && Number.isInteger(Number(given)) ? Number(given) : 4747;
/** @type {Awaited<ReturnType<typeof startEditor>> | undefined} */
let editor;
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await editor?.close();
  process.exit(0);
};
/* A supervisor killed outright (SIGKILL, a crash) cannot stop this worker: without it, the worker would keep the
   port as an orphan. Leave on our own when the supervisor is gone, releasing the port for the next Editor. */
const supervisorPid = Number(process.env.BOBBYFILM_EDITOR_SUPERVISOR);
if (Number.isInteger(supervisorPid) && supervisorPid > 0) {
  const watchSupervisor = setInterval(() => {
    try { process.kill(supervisorPid, 0); } catch { clearInterval(watchSupervisor); void stop(); }
  }, 2000);
  watchSupervisor.unref();
}
/* the port is taken (by something else: the CLI asks run.json for a running Editor first) or reserved (Windows keeps
   ranges for Hyper-V and WSL, and refuses them with EACCES): any free one does, the CLI finds it through run.json */
const taken = (/** @type {unknown} */ e) => ['EADDRINUSE', 'EACCES'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '');
try {
  editor = await startEditor({ port, advertise: true, onQuit: stop, indexMedia: true }).catch((e) => {
    if (!port || !taken(e)) throw e;
    /* started again after an end: another Editor took the port meanwhile, and it is the one to use */
    if (process.env.BOBBYFILM_EDITOR_RESTARTED === '1') {
      console.error(`port ${port} is taken by another Editor now; this one stops`);
      process.exit(0);
    }
    console.error(`port ${port} is not free; Editor takes another`);
    return startEditor({ port: 0, advertise: true, onQuit: stop, indexMedia: true });
  });
} catch (e) {
  console.error(e);
  process.exit(1);
}
console.log(`BobbyFilm Editor · ${editor.origin}`);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

/** The supervisor (see the top): never returns; it ends with the Editor it keeps. */
async function supervise() {
  const { editorHome } = await import('./projects.mjs');
  const alive = (/** @type {number} */ pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const advertisedPid = () => {
    try { return Number(JSON.parse(readFileSync(join(editorHome(), 'run.json'), 'utf8')).pid) || null; } catch { return null; }
  };
  /** @type {number[]} */
  const ends = [];
  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null;
  let stopping = false;
  const start = (/** @type {boolean} */ restarted) => {
    /** @type {NodeJS.ProcessEnv} */
    const env = { ...process.env, BOBBYFILM_EDITOR_WORKER: '1', BOBBYFILM_EDITOR_SUPERVISOR: String(process.pid) };
    if (restarted) env.BOBBYFILM_EDITOR_RESTARTED = '1';
    const worker = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env, stdio: 'inherit', windowsHide: true });
    child = worker;
    worker.once('exit', (code, signal) => {
      if (stopping || code === 0) process.exit(code ?? 0);
      const now = Date.now();
      ends.push(now);
      while (ends.length && now - /** @type {number} */ (ends[0]) > 60_000) ends.shift();
      if (ends.length >= 5) {
        console.error('Editor ended 5 times within a minute; it is not started again');
        process.exit(1);
      }
      const other = advertisedPid();
      if (other && other !== worker.pid && alive(other)) process.exit(0);
      console.error(`Editor ended (${signal ?? `exit code ${code}`}); starting it again`);
      setTimeout(() => start(true), 1000);
    });
  };
  const stop = (/** @type {NodeJS.Signals} */ signal) => {
    stopping = true;
    if (child?.exitCode === null) {
      /* On Windows, kill the worker's whole tree: stopping the worker alone leaves its plugin hosts and browsers
         behind, and they can hold the port the next Editor needs. */
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
          .once('error', () => child?.kill(signal))
          .once('exit', () => process.exit(0));
        return;
      }
      child.kill(signal);
    } else process.exit(0);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  start(false);
  await new Promise(() => {});
}
