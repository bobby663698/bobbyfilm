import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { programFiles, unlistedProgramFiles } from './installer-files.mjs';

const nsh = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8');

test('the installer script names BobbyFilm\'s program files, and a packaged file it misses is found', async (t) => {
  const lists = programFiles(nsh, 'BobbyFilm.exe');
  for (const file of ['bobbyfilm.exe', 'ffmpeg.dll', 'resources.pak', 'resources\\app.asar', 'resources\\app-update.yml', 'resources\\elevate.exe', 'bobbyfilm.cmd', 'seed-projects.cmd']) {
    assert.ok(lists.files.includes(file), file);
  }
  assert.deepEqual(lists.folders, ['locales', 'resources\\app.asar.unpacked', 'resources\\cli', 'resources\\runtime\\ffmpeg', 'resources\\runtime\\ms-playwright', 'resources\\runtime\\node', 'resources\\runtime\\git', 'resources\\templates', 'resources\\community']);

  /* a packaged app with every listed file, as electron-builder lays it out */
  const app = await mkdtemp(join(tmpdir(), 'bf-installer-files-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  const put = async (/** @type {string} */ path) => {
    const file = join(app, ...path.split('\\'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'bundled');
  };
  for (const file of lists.files) await put(file === 'bobbyfilm.exe' ? 'BobbyFilm.exe' : file);
  for (const folder of lists.folders) await put(`${folder}\\deep\\file.bin`);
  assert.deepEqual(unlistedProgramFiles(app, lists), []);

  /* what a later Electron or a new bundled program would add */
  for (const added of ['new.dll', 'plugins\\one.dll', 'resources\\extra.bin', 'resources\\runtime\\python\\python.exe']) await put(added);
  assert.deepEqual(unlistedProgramFiles(app, lists).sort(), ['new.dll', 'plugins\\', 'resources\\extra.bin', 'resources\\runtime\\python\\']);
});

test('the uninstaller deletes folders whole only where they are BobbyFilm\'s own, and asks for no other program', () => {
  /* the installation folder, resources and resources\runtime may hold a person's files: never `RMDir /r` on them */
  const recursive = nsh.split(/\r?\n/).filter((line) => /^\s*RMDir\s+\/r\b/.test(line)).map((line) => line.trim());
  assert.deepEqual(recursive, [
    'RMDir /r "$INSTDIR\\${NAME}"',
    // the stash of the previous version set aside by the upgrade guard, removed once install succeeded
    'RMDir /r "$INSTDIR\\${BOBBYFILM_OLD_DIR}"',
  ]);
  assert.match(nsh, /Abort "Previous update still present/);
  assert.doesNotMatch(nsh.split('!macro customInstall')[0], /RMDir \/r .*BOBBYFILM_OLD_DIR/);
  /* a check that needs PowerShell stops the installation where a policy or a virus scanner blocks it */
  assert.doesNotMatch(nsh, /powershell|nsExec/i);
  assert.doesNotMatch(nsh, /MessageBox|\bQuit\b/);
});
