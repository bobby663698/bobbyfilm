/**
 * An update's way back (Windows): what is kept of the version an update replaces, whether the new one got going, and
 * putting the old one back when it did not. No Electron here, so `node --test` drives it with a scratch folder.
 *
 *   before installing   backupInstall: <data>/update-backup/<version>/ holds the program being replaced: its executable
 *                       and resources/app.asar (the runtime beside them an older version reads too). Both go back
 *                       together: Electron checks the asar header's hash, which the executable carries. And
 *                       update-install.json { from, to }
 *   at launch           noteLaunch: the update was applied (the running version is the pending one) → update-health
 *                       counts the launch; a launch that reaches the window (`markHealthy`) clears it. A launch that
 *                       never gets that far leaves the count, and the next launch rolls back. A pending update the
 *                       app still runs before means the install never happened: the note goes, nothing else.
 *   roll back           rollbackScript / startRollback: a small cmd script waits for this process to let go of its
 *                       executable, copies the kept executable and app.asar over the new ones, and starts the app
 *                       again.
 *
 * macOS is not handled here: an update replaces the whole app bundle through ShipIt, and changing files inside a
 * signed bundle would break its signature (update-launch.mjs covers a pending install there).
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/* not update-pending.json: that one is macOS's note of a ready update (update-launch.mjs) */
export const PENDING_FILE = 'update-install.json';
export const HEALTH_FILE = 'update-health.json';
export const BACKUP_DIR = 'update-backup';
export const PREVIOUS_FILE = 'previous.json';
export const ROLLBACK_SCRIPT = 'update-rollback.cmd';
/** launches after an update that may fail to reach the window before the next one puts the old version back */
export const MAX_UNHEALTHY_LAUNCHES = 2;
/** how often the rollback script tries to move a file into place before it gives up (about a second apart) */
export const ROLLBACK_TRIES = 20;

const writeJson = (file, value) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value)}\n`);
};
const readJson = (file) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
};
const iso = (now) => new Date(now).toISOString();
/* the update went in when the app running now is no longer the version that started it */
const wasInstalled = (pending, version) => version !== pending.from;

/** The update about to be installed: written right before the app quits for it. */
export function writePendingInstall(dir, { from, to, installDir, exe, now = Date.now() }) {
  writeJson(join(dir, PENDING_FILE), { from, to, at: iso(now), installDir, exe });
}

export function readPendingInstall(dir) {
  const pending = readJson(join(dir, PENDING_FILE));
  return pending && typeof pending.to === 'string' ? pending : null;
}

export function clearPendingInstall(dir) {
  rmSync(join(dir, PENDING_FILE), { force: true });
}

/** One line in logs/updates.log (the same shape updates.mjs writes): state and versions only. */
export function logUpdateEvent(dir, entry) {
  try {
    mkdirSync(join(dir, 'logs'), { recursive: true });
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
    writeFileSync(join(dir, 'logs', 'updates.log'), `${line}\n`, { flag: 'a' });
  } catch { /* a log is never worth failing over */ }
}

/**
 * Copy a file as it is on disk. Electron's fs takes a path that ends in .asar for the folder inside the archive, so
 * copying app.asar itself (the installed one, or the kept copy) fails there unless asar handling is off for the call.
 */
export function copyAsFile(from, to, copy = copyFileSync) {
  const had = 'noAsar' in process;
  const noAsar = process.noAsar;
  process.noAsar = true;
  try { copy(from, to); } finally { if (had) process.noAsar = noAsar; else delete process.noAsar; }
}

/**
 * Keep the program of the version being replaced: its executable and its app.asar. Returns `{ ok: true, version }` or
 * `{ ok: false, error }`; never throws (an update goes on without a backup, just without a way back).
 */
export function backupInstall(dir, { version, installDir, exe, now = Date.now(), copy = copyAsFile }) {
  try {
    const source = join(installDir, 'resources', 'app.asar');
    const program = join(installDir, exe || 'bobbyfilm.exe');
    if (!existsSync(source) || !existsSync(program)) return { ok: false, error: 'no-program' };
    const root = join(dir, BACKUP_DIR);
    const target = join(root, version);
    /* the one kept before this backup: it stays as the second copy */
    const older = previousBackup(dir)?.version ?? null;
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    copy(program, join(target, exe || 'bobbyfilm.exe'));
    copy(source, join(target, 'app.asar'));
    writeJson(join(target, 'backup.json'), { version, at: iso(now), installDir, exe: exe || 'bobbyfilm.exe' });
    writeJson(join(root, PREVIOUS_FILE), { version, at: iso(now) });
    /* only this one and the one before it are kept */
    for (const name of readdirSync(root)) {
      if (name === version || name === PREVIOUS_FILE || name === older) continue;
      rmSync(join(root, name), { recursive: true, force: true });
    }
    return { ok: true, version };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.code ?? error.message : String(error) };
  }
}

/** The kept copy of the version before the running one, if there is one that is complete. */
export function previousBackup(dir) {
  const root = join(dir, BACKUP_DIR);
  const previous = readJson(join(root, PREVIOUS_FILE));
  if (!previous || typeof previous.version !== 'string') return null;
  const folder = join(root, previous.version);
  const meta = readJson(join(folder, 'backup.json'));
  if (!meta || !existsSync(join(folder, 'app.asar')) || !existsSync(join(folder, meta.exe || 'bobbyfilm.exe'))) return null;
  return { version: meta.version, at: meta.at, dir: folder, installDir: meta.installDir, exe: meta.exe || 'bobbyfilm.exe' };
}

/**
 * What this launch is: the first after an update that was applied (`applied`), one after an update that never
 * happened (`notApplied`), or a repeat after a launch that did not reach the window (`rollback` names the kept
 * version to put back; the caller rolls back and exits).
 * @param {{ version: string, now?: number }} options the version running now
 */
export function noteLaunch(dir, { version, now = Date.now() }) {
  const pending = readPendingInstall(dir);
  if (pending) {
    clearPendingInstall(dir);
    if (wasInstalled(pending, version)) {
      /* the new version is running: this launch has to reach the window (markHealthy), or the next one rolls back */
      writeJson(join(dir, HEALTH_FILE), { version, launches: 1, at: iso(now) });
      return { applied: true, notApplied: false, rollback: null };
    }
    return { applied: false, notApplied: true, rollback: null };
  }
  const health = readJson(join(dir, HEALTH_FILE));
  if (!health || typeof health.version !== 'string') return { applied: false, notApplied: false, rollback: null };
  if (health.version !== version) {
    rmSync(join(dir, HEALTH_FILE), { force: true });
    return { applied: false, notApplied: false, rollback: null };
  }
  const backup = previousBackup(dir);
  if (backup && backup.version !== version && health.launches + 1 >= MAX_UNHEALTHY_LAUNCHES) {
    return { applied: false, notApplied: false, rollback: backup };
  }
  writeJson(join(dir, HEALTH_FILE), { ...health, launches: (Number(health.launches) || 0) + 1, at: iso(now) });
  return { applied: false, notApplied: false, rollback: null };
}

/** The window is up in this version: the update took, and there is nothing to roll back from. */
export function markHealthy(dir, version) {
  const health = readJson(join(dir, HEALTH_FILE));
  if (health && health.version === version) rmSync(join(dir, HEALTH_FILE), { force: true });
  const pending = readPendingInstall(dir);
  if (pending && wasInstalled(pending, version)) clearPendingInstall(dir);
}

/**
 * The cmd script that puts the kept version back once this process has exited and starts it again. `dir` is the
 * app's data folder (where the health notes are); `backup` is what previousBackup returned. Both files are copied
 * under temporary names first, then moved into place; each move is tried again until the running app has let go of
 * its executable (a few seconds at most), so a copy or move that fails part way leaves the program as it was and
 * the notes for the next launch to try again. The pause between tries uses Windows' own ping by its full path: the
 * PATH here is whatever started the app, and a shell's PATH can put another ping (or tasklist, or find) first.
 */
export function rollbackScript({ dir, backup }) {
  const installDir = String(backup.installDir ?? '').replace(/%/g, '%%');
  const exe = backup.exe || 'bobbyfilm.exe';
  const kept = backup.dir.replace(/%/g, '%%');
  const data = dir.replace(/%/g, '%%');
  return [
    '@echo off',
    'setlocal',
    `set "T=${installDir}"`,
    `set "K=${kept}"`,
    `set "X=${exe}"`,
    'set "B=%SystemRoot%\\System32"',
    ':putback',
    'copy /Y "%K%\\%X%" "%T%\\%X%.rollback" >nul',
    'if errorlevel 1 goto done',
    'copy /Y "%K%\\app.asar" "%T%\\resources\\app.asar.rollback" >nul',
    'if errorlevel 1 goto done',
    'set "R=0"',
    ':exe-try',
    'move /Y "%T%\\%X%.rollback" "%T%\\%X%" >nul',
    'if not errorlevel 1 goto move-asar',
    'set /a R+=1',
    `if %R% GEQ ${ROLLBACK_TRIES} goto done`,
    '"%B%\\ping.exe" -n 2 127.0.0.1 >nul',
    'goto exe-try',
    ':move-asar',
    'set "R=0"',
    ':asar-try',
    'move /Y "%T%\\resources\\app.asar.rollback" "%T%\\resources\\app.asar" >nul',
    'if not errorlevel 1 goto finish',
    'set /a R+=1',
    `if %R% GEQ ${ROLLBACK_TRIES} goto done`,
    '"%B%\\ping.exe" -n 2 127.0.0.1 >nul',
    'goto asar-try',
    ':finish',
    `del "${data}\\${HEALTH_FILE}" >nul 2>nul`,
    `del "${data}\\${PENDING_FILE}" >nul 2>nul`,
    'start "" "%T%\\%X%"',
    ':done',
    'endlocal',
    '',
  ].join('\r\n');
}

/**
 * Start the rollback script and leave it to finish after this process has gone. The caller quits right after.
 * @returns {{ ok: true, script: string } | { ok: false, error: string }}
 */
export function startRollback({ dir, backup, spawn = nodeSpawn }) {
  try {
    const script = join(dir, ROLLBACK_SCRIPT);
    mkdirSync(dir, { recursive: true });
    writeFileSync(script, rollbackScript({ dir, backup }));
    spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return { ok: true, script };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
