import { test } from 'node:test';
import { writeUiInstaller } from './editor-ui-upgrade.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/* RFC 4122 version 5, as builder-util-runtime's UUID.v5 makes it */
function uuidV5(name, namespace) {
  const hash = createHash('sha1').update(Buffer.concat([Buffer.from(namespace.replace(/-/g, ''), 'hex'), Buffer.from(name, 'utf8')])).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

test('the Windows installer keeps the videos under node_modules', () => {
  /* release.mjs builds as it is run, so its setting is read as written */
  const script = readFileSync(new URL('./release.mjs', import.meta.url), 'utf8');
  assert.match(script, /nsis: \{[^}]*preCompressedFileExtensions: null/s);
});

test('the Windows update sets program files aside on the same volume as the install', () => {
  /* $PLUGINSDIR is on %TEMP%'s drive; renaming $INSTDIR's files there fails when the app is on another drive */
  const nsh = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8');
  assert.ok(!nsh.includes('$PLUGINSDIR\\old-install'), 'must not move program files to $PLUGINSDIR');
  assert.match(nsh, /Rename "\$INSTDIR\\\$\{NAME\}" "\$INSTDIR\\\$\{BOBBYFILM_OLD_DIR\}\\\$\{NAME\}"/);
  assert.match(nsh, /!macro customInstall[\s\S]*?RMDir \/r "\$INSTDIR\\\$\{BOBBYFILM_OLD_DIR\}"/);
});

test('a Windows silent install over a stale uninstall record (its uninstaller is gone) does not wait on it', {
  skip: process.platform !== 'win32', timeout: 240_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-stale-uninstall-'));
  const name = `bobbyfilm-stale-${randomUUID()}`;
  const appId = `dev.bobbyfilm.${name}`;
  const install = join(scratch, 'Installed app');
  const app = join(scratch, 'app');
  const bootstrap = join(scratch, 'builder');
  const output = join(scratch, 'out');
  const require = createRequire(import.meta.url);
  const builder = require('electron-builder');
  /* electron-builder's key for this app: UUID v5 of the appId in NsisTarget's namespace (com.bobbyfilm.desktop
     gives 5a14bf4c-85fc-59e4-9151-8210386b86f7) */
  const guid = uuidV5(appId, '50e065bc-3134-11e6-9bab-38c9862bdaf3');
  const key = `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`;
  const ps = (command) => spawnSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' });
  const put = async (file, text) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); };
  try {
    await put(join(app, `${name}.exe`), '1.0.1');
    for (const file of ['ffmpeg.dll', 'locales/en-US.pak', 'resources/app.asar', 'resources/app.asar.unpacked/node_modules/bobbyfilm/package.json']) await put(join(app, file), 'bundled');
    await put(join(bootstrap, 'package.json'), JSON.stringify({ name, version: '1.0.1', author: 'BobbyFilm', description: 'Installer test' }));
    const paths = await builder.build({
      projectDir: bootstrap, prepackaged: app, publish: 'never', win: ['nsis'], x64: true,
      config: {
        appId, productName: name, electronVersion: require('electron/package.json').version,
        directories: { output, buildResources: bootstrap }, win: { signAndEditExecutable: false },
        nsis: {
          include: fileURLToPath(new URL('../build/installer.nsh', import.meta.url)),
          oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
          createDesktopShortcut: false, createStartMenuShortcut: false, deleteAppDataOnUninstall: false,
        },
      },
    });
    const installer = paths.find((path) => path.endsWith('.exe'));
    /* what a folder copied over by hand leaves behind: a record whose uninstaller is not there */
    const gone = join(scratch, 'gone folder', 'Uninstall app.exe');
    const added = ps(`New-Item -Path '${key}' -Force | Out-Null; Set-ItemProperty -Path '${key}' -Name DisplayName -Value 'bobbyfilm 0.0.1'; Set-ItemProperty -Path '${key}' -Name UninstallString -Value '"${gone}" /currentuser'; Set-ItemProperty -Path '${key}' -Name QuietUninstallString -Value '"${gone}" /currentuser /S'`);
    assert.equal(added.status, 0, added.stderr);
    const result = spawnSync(installer, ['/S', `/D=${install}`], { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 90_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, 'the silent install finished');
    assert.equal(await readFile(join(install, `${name}.exe`), 'utf8'), '1.0.1');
    /* the record now names this version's uninstaller, in the folder it was installed to */
    const after = ps(`(Get-ItemProperty -Path '${key}' -ErrorAction SilentlyContinue).UninstallString`);
    assert.match(after.stdout, new RegExp(`^"${install.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\\\Uninstall ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.exe"`));
  } finally {
    ps(`Remove-Item -Path '${key}' -Recurse -Force -ErrorAction SilentlyContinue`);
    const uninstaller = join(install, `Uninstall ${name}.exe`);
    if (existsSync(uninstaller)) {
      const copy = join(scratch, 'uninstall.exe');
      await copyFile(uninstaller, copy);
      spawnSync(copy, ['/S', `_?=${install}`], { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 90_000 });
    }
    await rm(scratch, { recursive: true, force: true });
  }
});

test('a Windows update or uninstall removes the program and keeps everything else in its folder', {
  skip: process.platform !== 'win32', timeout: 480_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-windows-upgrade-'));
  const name = `bobbyfilm-fixture-${randomUUID()}`;
  /* a folder name with a space and non-ASCII characters, as many people's are */
  const install = join(scratch, 'Installed app 安装');
  const alone = join(scratch, 'App alone');
  const bootstrap = join(scratch, 'builder');
  const require = createRequire(import.meta.url);
  const builder = require('electron-builder');
  const run = (exe, args) => {
    const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 90_000 });
    assert.ifError(result.error);
    return result.status;
  };
  /* the installed uninstaller, run as electron-builder runs it: from a copy, so it can remove itself, and waited for */
  const uninstall = async (folder) => {
    const copy = join(scratch, 'uninstall.exe');
    await copyFile(join(folder, `Uninstall ${name}.exe`), copy);
    return run(copy, ['/S', `_?=${folder}`]);
  };
  const put = async (file, text) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  const ui = ['app.asar.unpacked', 'cli'].map(copy => 'resources/' + copy + '/node_modules/bobbyfilm/editor/ui/dist');
  const old = 'assets/old-D2hV2d3B.js', changed = 'assets/edited-DSMdSsh3.js', active = 'assets/main-SDi3QWeF.js';
  const current = new Map([[active, 'bundled']]);
  const oldDigest = createHash('sha256').update('bundled').digest('hex');
  const history = [old, changed, active].map(asset => oldDigest + '  ' + asset).join('\n');
  const include = join(scratch, 'setup-ui.nsh');
  writeUiInstaller(include, current, history);
  /* an app laid out as BobbyFilm's is; `ours`: with BobbyFilm's installer script, else electron-builder's own, whose
     uninstaller deletes the whole folder (BobbyFilm 0.4.0 and earlier) */
  const build = async (version, ours) => {
    const app = join(scratch, `app-${version}`);
    const output = join(scratch, `out-${version}`);
    await put(join(app, `${name}.exe`), version);
    await put(join(app, 'community-url.txt'), 'default');
    for (const file of ['ffmpeg.dll', 'locales/en-US.pak', 'resources/app.asar', 'resources/app.asar.unpacked/node_modules/bobbyfilm/package.json',
      'resources/runtime/ffmpeg/ffmpeg.exe', `resources/runtime/ms-playwright/browser-${version}/headless.exe`]) {
      await put(join(app, file), 'bundled');
    }
    for (const folder of ui) {
      for (const asset of (ours ? [active] : [old, changed, active])) await put(join(app, folder, asset), 'bundled');
    }
    await put(join(app, 'resources/templates/product/bobbyfilm.html'), `template-${version}`);
    await put(join(app, 'resources/templates/product/meta.json'), '{"name":"product"}');
    await put(join(bootstrap, 'package.json'), JSON.stringify({ name, version, author: 'BobbyFilm', description: 'Installer test' }));
    const paths = await builder.build({
      projectDir: bootstrap, prepackaged: app, publish: 'never', win: ['nsis'], x64: true,
      config: {
        appId: `dev.bobbyfilm.${name}`, productName: name, electronVersion: require('electron/package.json').version,
        directories: { output, buildResources: bootstrap }, win: { signAndEditExecutable: false },
        nsis: {
          ...(ours ? { include } : {}),
          oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
          createDesktopShortcut: false, createStartMenuShortcut: false, deleteAppDataOnUninstall: false,
        },
      },
    });
    return paths.find(path => path.endsWith('.exe'));
  };
  /* what a person keeps in the folder the app is installed in: a project, a file of their own, and files inside
     the folders the app shares with them */
  const kept = {
    'My project/bobbyfilm.html': 'user work',
    'My project/.bobbyfilm/history/original': 'version history',
    'notes.txt': 'personal',
    'resources/footage.mp4': 'footage',
    'resources/runtime/User project/bobbyfilm.html': 'more user work',
    'resources/templates/product/.bobbyfilm/chat/sessions.json': '{"version":1,"sessions":[]}',
  };
  const keptAll = async () => {
    for (const [file, text] of Object.entries(kept)) assert.equal(await readFile(join(install, file), 'utf8'), text, file);
  };
  const browser = (version) => join(install, 'resources', 'runtime', 'ms-playwright', `browser-${version}`);
  try {
    const legacy = await build('1.0.0', false);
    const update = await build('1.0.1', true);
    assert.equal(run(legacy, ['/S', `/D=${install}`]), 0);
    for (const [file, text] of Object.entries(kept)) await put(join(install, file), text);

    const checkUi = async folder => {
      assert.equal(await readFile(join(folder, 'community-url.txt'), 'utf8'), 'personal');
      for (const root of ui) {
        assert.equal(existsSync(join(folder, root, old)), false, 'a proven obsolete file was removed');
        assert.equal(await readFile(join(folder, root, changed), 'utf8'), 'modified', 'changed file was left alone');
        assert.equal(await readFile(join(folder, root, active), 'utf8'), 'bundled', 'current file was retained');
        assert.equal(await readFile(join(folder, root, 'assets/notes.txt'), 'utf8'), 'unknown');
      }
    };
    const customize = async folder => {
      await put(join(folder, 'community-url.txt'), 'personal');
      for (const root of ui) {
        await put(join(folder, root, old), 'bundled');
        await put(join(folder, root, changed), 'modified');
        await put(join(folder, root, 'assets/notes.txt'), 'unknown');
      }
    };
    await customize(install);

    /* over a version whose own uninstaller deletes the whole folder: no question, nothing lost */
    assert.equal(run(update, ['/S']), 0);
    assert.equal(await readFile(join(install, `${name}.exe`), 'utf8'), '1.0.1');
    await keptAll();
    await checkUi(install);
    /* the previous version's program files went, they are not left under the new ones */
    assert.equal(existsSync(browser('1.0.0')), false);
    assert.equal(existsSync(browser('1.0.1')), true);
    /* the new version's templates are written over the old ones, and what the person kept in a template stays */
    assert.equal(await readFile(join(install, 'resources/templates/product/bobbyfilm.html'), 'utf8'), 'template-1.0.1');

    /* Simulate the updater's uninstall in a separate process with one program file locked.
       Other files have already moved when ffmpeg.dll is found to be busy. */
    const retry = join(scratch, 'retry-uninstall.exe');
    await copyFile(join(install, `Uninstall ${name}.exe`), retry);
    const busy = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      "$ErrorActionPreference = 'Stop'",
      "$file = [IO.File]::Open((Join-Path $env:BF_TEST_DIR 'ffmpeg.dll'), 'Open', 'Read', 'None')",
      "try { $u = Start-Process -WindowStyle Hidden -FilePath $env:BF_TEST_UNINSTALL -ArgumentList @('/S','/KEEP_APP_DATA','--updated',('_?=' + $env:BF_TEST_DIR)) -Wait -PassThru; exit $u.ExitCode } finally { $file.Dispose() }",
    ].join('; ')], { windowsHide: true, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, BF_TEST_DIR: install, BF_TEST_UNINSTALL: retry } });
    assert.ifError(busy.error);
    assert.equal(busy.status, 2, busy.stderr);
    assert.equal(existsSync(join(install, '.bobbyfilm-old')), false, 'a successful rollback permits retry');
    assert.equal(await readFile(join(install, `${name}.exe`), 'utf8'), '1.0.1');
    await keptAll();
    await checkUi(install);

    /* An interrupted update which still has data requires recovery. Never clear it to make progress. */
    const backup = join(install, '.bobbyfilm-old');
    await put(join(backup, 'keep.txt'), 'recovery');
    assert.notEqual(run(update, ['/S', `/D=${install}`]), 0);
    assert.equal(await readFile(join(backup, 'keep.txt'), 'utf8'), 'recovery');
    await rename(backup, join(scratch, 'prior-backup'));

    /* over a version that has this uninstaller */
    assert.equal(run(update, ['/S']), 0);
    assert.equal(await readFile(join(install, `${name}.exe`), 'utf8'), '1.0.1');
    await keptAll();
    assert.equal(await readFile(join(install, 'resources/templates/product/bobbyfilm.html'), 'utf8'), 'template-1.0.1');

    await checkUi(install);
    /* uninstalling removes the program and leaves the folder with what the person keeps in it */
    assert.equal(await uninstall(install), 0);
    for (const gone of [`${name}.exe`, `Uninstall ${name}.exe`, 'ffmpeg.dll', 'locales', 'resources/app.asar', 'resources/app.asar.unpacked',
      'resources/runtime/ffmpeg', 'resources/runtime/ms-playwright']) {
      assert.equal(existsSync(join(install, gone)), false, gone);
    }
    /* the templates are the program's, but one holding the person's chats stays with them */
    assert.equal(existsSync(join(install, 'resources/templates/product/bobbyfilm.html')), true, 'templates holding user data stay on uninstall');
    await keptAll();

    /* Refuse a redirected asset root without touching the target outside this test installation. */
    const shared = join(scratch, 'shared');
    const junction = join(alone, ui[0], 'assets');
    await put(join(shared, 'old-D2hV2d3B.js'), 'bundled');
    await mkdir(dirname(junction), { recursive: true });
    await symlink(shared, junction, 'junction');
    try {
      assert.notEqual(run(update, ['/S', `/D=${alone}`]), 0);
      assert.equal(await readFile(join(shared, 'old-D2hV2d3B.js'), 'utf8'), 'bundled');
      assert.equal(existsSync(join(shared, 'main-SDi3QWeF.js')), false);
    } finally { await unlink(junction); }

    /* An unregistered copy will be overlaid without an old uninstall step. */
    await customize(alone);
    assert.equal(run(update, ['/S', `/D=${alone}`]), 0);
    assert.equal(await readFile(join(alone, `${name}.exe`), 'utf8'), '1.0.1');
    await checkUi(alone);
    assert.equal(await uninstall(alone), 0);
    assert.equal(existsSync(alone), false);
  } finally {
    for (const folder of [install, alone]) {
      if (existsSync(join(folder, `Uninstall ${name}.exe`))) await uninstall(folder).catch(() => {});
    }
    /* the copy of itself an installer keeps for the updater */
    if (process.env.LOCALAPPDATA) await rm(join(process.env.LOCALAPPDATA, `${name}-updater`), { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  }
});
