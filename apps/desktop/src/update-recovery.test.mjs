import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BACKUP_DIR, HEALTH_FILE, MAX_UNHEALTHY_LAUNCHES, PENDING_FILE, PREVIOUS_FILE, ROLLBACK_SCRIPT, ROLLBACK_TRIES,
  backupInstall, clearPendingInstall, copyAsFile, markHealthy, noteLaunch, previousBackup, readPendingInstall, rollbackScript,
  startRollback, writePendingInstall,
} from './update-recovery.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'bf-update-recovery-'));
/* an installation as the installer leaves it: the program's code beside its runtime */
const install = (root, asar = 'old code') => {
  const dir = join(root, 'installed');
  mkdirSync(join(dir, 'resources'), { recursive: true });
  writeFileSync(join(dir, 'resources', 'app.asar'), asar);
  writeFileSync(join(dir, 'bobbyfilm.exe'), 'exe');
  return dir;
};
const read = (dir, name) => JSON.parse(readFileSync(join(dir, name), 'utf8'));

test('an update keeps the program of the version it replaces, and the one before it', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root, 'version 1.0.0');
  const first = backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  assert.deepEqual(first, { ok: true, version: '1.0.0' });
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '1.0.0', 'app.asar'), 'utf8'), 'version 1.0.0');
  /* the executable goes with it: Electron checks the asar header's hash, which the executable carries */
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '1.0.0', 'bobbyfilm.exe'), 'utf8'), 'exe');
  assert.deepEqual(read(dir, join(BACKUP_DIR, PREVIOUS_FILE)), { version: '1.0.0', at: new Date(1_000).toISOString() });
  assert.deepEqual(read(dir, join(BACKUP_DIR, '1.0.0', 'backup.json')), {
    version: '1.0.0', at: new Date(1_000).toISOString(), installDir: app, exe: 'bobbyfilm.exe',
  });

  /* the update ran, the new version is running; its own update keeps 1.0.0 as well as 2.0.0 */
  writeFileSync(join(app, 'resources', 'app.asar'), 'version 2.0.0');
  backupInstall(dir, { version: '2.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 2_000 });
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '1.0.0', 'app.asar'), 'utf8'), 'version 1.0.0');
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '2.0.0', 'app.asar'), 'utf8'), 'version 2.0.0');
  assert.equal(read(dir, join(BACKUP_DIR, PREVIOUS_FILE)).version, '2.0.0');

  /* a third: 1.0.0 goes, 2.0.0 (the one before) stays, 3.0.0 is kept */
  writeFileSync(join(app, 'resources', 'app.asar'), 'version 3.0.0');
  backupInstall(dir, { version: '3.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 3_000 });
  assert.equal(existsSync(join(dir, BACKUP_DIR, '1.0.0')), false);
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '2.0.0', 'app.asar'), 'utf8'), 'version 2.0.0');
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '3.0.0', 'app.asar'), 'utf8'), 'version 3.0.0');
  assert.equal(read(dir, join(BACKUP_DIR, PREVIOUS_FILE)).version, '3.0.0');
});

test('the same version backed up twice keeps one copy; what previousBackup names is the one before the running version', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root, 'version 2.0.0');
  backupInstall(dir, { version: '2.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  writeFileSync(join(app, 'resources', 'app.asar'), 'version 2.0.0 again');
  backupInstall(dir, { version: '2.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 2_000 });
  assert.equal(readFileSync(join(dir, BACKUP_DIR, '2.0.0', 'app.asar'), 'utf8'), 'version 2.0.0 again');
  assert.deepEqual(previousBackup(dir), {
    version: '2.0.0', at: new Date(2_000).toISOString(), dir: join(dir, BACKUP_DIR, '2.0.0'), installDir: app, exe: 'bobbyfilm.exe',
  });
  /* a backup folder that lost either file is no backup */
  writeFileSync(join(dir, BACKUP_DIR, PREVIOUS_FILE), JSON.stringify({ version: '9.9.9' }));
  assert.equal(previousBackup(dir), null);
  writeFileSync(join(dir, BACKUP_DIR, PREVIOUS_FILE), JSON.stringify({ version: '2.0.0' }));
  rmSync(join(dir, BACKUP_DIR, '2.0.0', 'app.asar'));
  assert.equal(previousBackup(dir), null);
  writeFileSync(join(dir, BACKUP_DIR, '2.0.0', 'app.asar'), 'version 2.0.0 again');
  rmSync(join(dir, BACKUP_DIR, '2.0.0', 'bobbyfilm.exe'));
  assert.equal(previousBackup(dir), null);
});

test('no backup is written when there is nothing to copy, and a copy that fails is reported, not thrown', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root);
  assert.deepEqual(backupInstall(dir, { version: '1.0.0', installDir: join(root, 'missing'), exe: 'bobbyfilm.exe' }), { ok: false, error: 'no-program' });
  rmSync(join(app, 'bobbyfilm.exe'));
  assert.deepEqual(backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe' }), { ok: false, error: 'no-program' });
  writeFileSync(join(app, 'bobbyfilm.exe'), 'exe');
  const failed = backupInstall(dir, {
    version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe',
    copy: () => { const error = new Error('disk full'); error.code = 'ENOSPC'; throw error; },
  });
  assert.deepEqual(failed, { ok: false, error: 'ENOSPC' });
  assert.equal(previousBackup(dir), null);
});

test('a copy made for the backup turns Electron asar handling off for the call, so app.asar is copied as a file', () => {
  const seen = [];
  copyAsFile('from', 'to', (from, to) => { seen.push({ from, to, noAsar: process.noAsar }); });
  assert.deepEqual(seen, [{ from: 'from', to: 'to', noAsar: true }]);
  assert.equal('noAsar' in process, false);
  /* a value that was there stays as it was, even when the copy throws */
  process.noAsar = false;
  assert.throws(() => copyAsFile('from', 'to', () => { throw new Error('no space'); }), /no space/);
  assert.equal(process.noAsar, false);
  delete process.noAsar;
});

test('the update being installed is noted before the app quits, and read back', () => {
  const dir = join(folder(), 'data');
  assert.equal(readPendingInstall(dir), null);
  writePendingInstall(dir, { from: '1.0.0', to: '1.1.0', installDir: 'C:\\Apps\\BobbyFilm', exe: 'bobbyfilm.exe', now: 1_000 });
  assert.deepEqual(readPendingInstall(dir), {
    from: '1.0.0', to: '1.1.0', at: new Date(1_000).toISOString(), installDir: 'C:\\Apps\\BobbyFilm', exe: 'bobbyfilm.exe',
  });
  assert.equal(existsSync(join(dir, PENDING_FILE)), true);
  clearPendingInstall(dir);
  assert.equal(readPendingInstall(dir), null);
  clearPendingInstall(dir);
  writeFileSync(join(dir, PENDING_FILE), 'not json');
  assert.equal(readPendingInstall(dir), null);
});

test('a launch after an update: the new version running counts once, and the window makes it healthy', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root, 'old');
  backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  writePendingInstall(dir, { from: '1.0.0', to: '1.1.0', installDir: app, exe: 'bobbyfilm.exe', now: 2_000 });

  /* the new version opened: the note is used up, and this launch is counted until the window is up */
  assert.deepEqual(noteLaunch(dir, { version: '1.1.0', now: 3_000 }), { applied: true, notApplied: false, rollback: null });
  assert.equal(readPendingInstall(dir), null);
  assert.deepEqual(read(dir, HEALTH_FILE), { version: '1.1.0', launches: 1, at: new Date(3_000).toISOString() });

  /* the window is up */
  markHealthy(dir, '1.1.0');
  assert.equal(existsSync(join(dir, HEALTH_FILE)), false);
  assert.deepEqual(noteLaunch(dir, { version: '1.1.0', now: 4_000 }), { applied: false, notApplied: false, rollback: null });
  assert.equal(existsSync(join(dir, HEALTH_FILE)), false);
});

test('a new version that never reaches the window twice in a row is put back to the one kept before it', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root, 'old');
  backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  writePendingInstall(dir, { from: '1.0.0', to: '1.1.0', installDir: app, exe: 'bobbyfilm.exe', now: 2_000 });

  /* first launch of the new version, which never got to the window (no markHealthy) */
  assert.equal(noteLaunch(dir, { version: '1.1.0', now: 3_000 }).applied, true);
  /* second launch: the count reaches the limit, and the kept 1.0.0 is named */
  const second = noteLaunch(dir, { version: '1.1.0', now: 4_000 });
  assert.equal(second.applied, false);
  assert.equal(second.notApplied, false);
  assert.equal(second.rollback.version, '1.0.0');
  assert.equal(second.rollback.dir, join(dir, BACKUP_DIR, '1.0.0'));
  assert.equal(second.rollback.installDir, app);
  assert.equal(MAX_UNHEALTHY_LAUNCHES, 2);

  /* after the script put the old version back, the old version starts with nothing to do */
  assert.deepEqual(noteLaunch(dir, { version: '1.0.0', now: 5_000 }), { applied: false, notApplied: false, rollback: null });
});

test('without a kept copy to go back to, an unhealthy new version is only counted; a launch of another version clears the count', () => {
  const root = folder();
  const dir = join(root, 'data');
  writePendingInstall(dir, { from: '1.0.0', to: '1.1.0', installDir: root, exe: 'bobbyfilm.exe', now: 1_000 });
  noteLaunch(dir, { version: '1.1.0', now: 2_000 });
  for (const now of [3_000, 4_000, 5_000]) {
    assert.deepEqual(noteLaunch(dir, { version: '1.1.0', now }), { applied: false, notApplied: false, rollback: null });
  }
  assert.equal(read(dir, HEALTH_FILE).launches, 4);

  /* someone went back by hand or installed another version: the count of 1.1.0 means nothing for it */
  assert.deepEqual(noteLaunch(dir, { version: '1.0.0', now: 6_000 }), { applied: false, notApplied: false, rollback: null });
  assert.equal(existsSync(join(dir, HEALTH_FILE)), false);
});

test('an update noted but never installed (the app runs the old version again) is noted as not applied', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root);
  backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  writePendingInstall(dir, { from: '1.0.0', to: '1.1.0', installDir: app, exe: 'bobbyfilm.exe', now: 2_000 });
  assert.deepEqual(noteLaunch(dir, { version: '1.0.0', now: 3_000 }), { applied: false, notApplied: true, rollback: null });
  assert.equal(readPendingInstall(dir), null);
  assert.equal(existsSync(join(dir, HEALTH_FILE)), false);
  /* and it is not counted as an unhealthy launch of anything */
  assert.deepEqual(noteLaunch(dir, { version: '1.0.0', now: 4_000 }), { applied: false, notApplied: false, rollback: null });
});

test('a backup of the version already running is never rolled back to', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root, 'same');
  backupInstall(dir, { version: '1.1.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  writePendingInstall(dir, { from: '1.0.0', to: '1.1.0', installDir: app, exe: 'bobbyfilm.exe', now: 2_000 });
  noteLaunch(dir, { version: '1.1.0', now: 3_000 });
  for (const now of [4_000, 5_000, 6_000]) {
    assert.equal(noteLaunch(dir, { version: '1.1.0', now }).rollback, null);
  }
});

test('the rollback script waits for the app to exit, puts the kept program back, and opens the app again', () => {
  const root = folder();
  const dir = join(root, 'data 100%');
  const app = join(root, 'Apps', 'Bobby Film');
  mkdirSync(join(app, 'resources'), { recursive: true });
  writeFileSync(join(app, 'resources', 'app.asar'), 'old code');
  writeFileSync(join(app, 'bobbyfilm.exe'), 'old exe');
  backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  const backup = previousBackup(dir);
  assert.ok(backup);
  const script = rollbackScript({ dir, backup });
  const lines = script.split('\r\n');
  assert.equal(lines.at(-1), '');
  assert.equal(script.includes('\n') && !/[^\r]\n/.test(script), true, 'cmd files want CRLF');
  assert.equal(lines[0], '@echo off');
  assert.ok(lines.includes(`set "T=${app.replace(/%/g, '%%')}"`));
  assert.ok(lines.includes(`set "K=${backup.dir.replace(/%/g, '%%')}"`));
  assert.ok(lines.includes('set "X=bobbyfilm.exe"'));
  /* no process listing to wait on: the pause between tries uses Windows' own ping, by full path, so a PATH from
     some shell (which may put another ping first) cannot take the wait away */
  assert.ok(lines.includes('set "B=%SystemRoot%\\System32"'));
  for (const line of lines.filter((l) => /\bping(\.exe)?\b/i.test(l) && !l.startsWith('set '))) {
    assert.ok(/^"%B%\\ping\.exe" -n 2 127\.0\.0\.1 >nul$/.test(line), `not a full path: ${line}`);
  }
  assert.ok(!/tasklist|find\.exe/i.test(script));
  /* both files are copied under temporary names, then moved into place: a failed copy leaves the program as it was */
  const exeCopy = lines.indexOf('copy /Y "%K%\\%X%" "%T%\\%X%.rollback" >nul');
  const asarCopy = lines.indexOf('copy /Y "%K%\\app.asar" "%T%\\resources\\app.asar.rollback" >nul');
  const exeMove = lines.indexOf('move /Y "%T%\\%X%.rollback" "%T%\\%X%" >nul');
  const asarMove = lines.indexOf('move /Y "%T%\\resources\\app.asar.rollback" "%T%\\resources\\app.asar" >nul');
  assert.ok(exeCopy > 0 && asarCopy === exeCopy + 2 && exeMove > asarCopy && asarMove > exeMove);
  assert.equal(lines[asarCopy + 1], 'if errorlevel 1 goto done');
  /* each move is tried again until the old process has let go, and the app starts again only after both went in */
  assert.equal(lines[exeMove + 1], 'if not errorlevel 1 goto move-asar');
  assert.equal(lines[exeMove + 2], 'set /a R+=1');
  assert.equal(lines[exeMove + 3], `if %R% GEQ ${ROLLBACK_TRIES} goto done`);
  assert.equal(lines[exeMove + 4], '"%B%\\ping.exe" -n 2 127.0.0.1 >nul');
  assert.equal(lines[exeMove + 5], 'goto exe-try');
  assert.equal(lines[exeMove - 1], ':exe-try');
  assert.equal(lines[exeMove - 2], 'set "R=0"');
  assert.equal(lines[asarMove + 1], 'if not errorlevel 1 goto finish');
  assert.equal(lines[asarMove + 2], 'set /a R+=1');
  assert.equal(lines[asarMove + 3], `if %R% GEQ ${ROLLBACK_TRIES} goto done`);
  assert.equal(lines[asarMove + 4], '"%B%\\ping.exe" -n 2 127.0.0.1 >nul');
  assert.equal(lines[asarMove + 5], 'goto asar-try');
  assert.equal(lines[asarMove - 1], ':asar-try');
  assert.equal(lines[asarMove - 2], 'set "R=0"');
  assert.equal(lines[asarMove - 3], ':move-asar');
  assert.ok(lines.indexOf(':finish') > asarMove);
  assert.ok(ROLLBACK_TRIES >= 10, 'long enough for a slow exit');
  assert.ok(script.includes(`del "${dir.replace(/%/g, '%%')}\\${HEALTH_FILE}"`));
  assert.ok(script.includes(`del "${dir.replace(/%/g, '%%')}\\${PENDING_FILE}"`));
  assert.ok(lines.includes('start "" "%T%\\%X%"'));
  /* a failed copy or move leaves the notes for the next launch to try again */
  assert.ok(script.indexOf('if errorlevel 1 goto done') < script.indexOf('del "'));
  assert.ok(script.indexOf('goto asar-try') < script.indexOf('del "'));
  /* every % that is the script's own stays, every % in a path is doubled */
  assert.equal(lines.filter((line) => line.startsWith('set "T=')).length, 1);
  assert.ok(!lines.some((line) => /data 100%(?!%)/.test(line)));
  assert.ok(script.includes('data 100%%'));
});

test('starting the rollback writes the script and runs it detached through cmd, hidden', () => {
  const root = folder();
  const dir = join(root, 'data');
  const app = install(root);
  backupInstall(dir, { version: '1.0.0', installDir: app, exe: 'bobbyfilm.exe', now: 1_000 });
  const backup = previousBackup(dir);
  const calls = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    return { unref: () => calls.push({ unref: true }) };
  };
  const started = startRollback({ dir, backup, spawn });
  assert.deepEqual(started, { ok: true, script: join(dir, ROLLBACK_SCRIPT) });
  assert.equal(readFileSync(join(dir, ROLLBACK_SCRIPT), 'utf8'), rollbackScript({ dir, backup }));
  assert.equal(calls[0].file, 'cmd.exe');
  assert.deepEqual(calls[0].args, ['/d', '/c', join(dir, ROLLBACK_SCRIPT)]);
  assert.deepEqual(calls[0].options, { detached: true, stdio: 'ignore', windowsHide: true });
  assert.deepEqual(calls[1], { unref: true });

  const failed = startRollback({ dir, backup, spawn: () => { throw new Error('no cmd'); } });
  assert.deepEqual(failed, { ok: false, error: 'no cmd' });
});
