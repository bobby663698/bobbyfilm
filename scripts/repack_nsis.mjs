/* Repackage an already-built win-unpacked tree into a NSIS installer, without rebuilding
   the app or downloading any runtime. Used to refresh a released installer when only a
   packaged-outside-asar resource (e.g. community-proxy.mjs) changed. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync, renameSync, mkdirSync, statfsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const source = process.argv[2];            // win-unpacked dir (with app.asar + resources)
const output = process.argv[3];            // where to write the Setup exe
if (!source || !output) {
  console.error('usage: node repack_nsis.mjs <win-unpacked-dir> <out-dir>');
  process.exit(2);
}

/* makensis makes a mapping of the whole installer in the temporary folder, and it fails when there is no room for
   it there ("error creating mmap"): the temporary folder of the machine may be on a drive that is full. The build
   writes it on a drive that has room instead. */
for (const drive of ['D', 'E', 'F', 'G']) {
  const root = `${drive}:\\`;
  if (!existsSync(root)) continue;
  try {
    if (statfsSync(root).bavail * statfsSync(root).bsize < 4 * 1024 ** 3) continue;
  } catch { continue; }
  const tmp = `${root}bobbyfilm-build-tmp`;
  mkdirSync(tmp, { recursive: true });
  process.env.TMP = tmp;
  process.env.TEMP = tmp;
  process.env.TMPDIR = tmp;
  console.log(`the build writes its temporary files on ${drive}: (${tmp})`);
  break;
}

/* What is in the folder but not in the package: the uninstaller of the copy it was installed in, and the
   helpers put there by hand (the person's own: a way to start it with the software renderer, two .reg files
   that set it to start with Windows). They are not part of what is published. */
const NOT_IN_THE_PACKAGE = [
  'Uninstall bobbyfilm.exe',
  '以软件渲染启动.cmd',
  '设置开机自启.reg',
  '取消开机自启.reg',
];
/* moved out of the way while the installer is made, and put back afterwards */
const moved = [];
for (const name of NOT_IN_THE_PACKAGE) {
  const from = resolve(source, name);
  if (!existsSync(from)) continue;
  const aside = resolve(source, '..', `.not-in-the-package-${name}`);
  try {
    renameSync(from, aside);
    moved.push([aside, from]);
  } catch { /* it stays: the installer will have it, and that is what it is made of */ }
}

process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
const builder = require(resolve(desktop, 'node_modules/electron-builder'));
try {
  await builder.build({
    prepackaged: source,
    projectDir: desktop,
    publish: 'never',
    win: ['nsis'],
    x64: true,
    config: {
      nsis: {
        include: resolve(desktop, 'build/installer.nsh'),
        preCompressedFileExtensions: null,
        oneClick: false,
        allowToChangeInstallationDirectory: true,
        perMachine: false,
        installerIcon: resolve(desktop, 'build/icon.ico'),
        uninstallerIcon: resolve(desktop, 'build/icon.ico'),
        shortcutName: 'bobbyfilm',
        deleteAppDataOnUninstall: false,
        artifactName: 'bobbyfilm-Setup-${arch}.${ext}',
      },
      appId: 'com.bobbyfilm.desktop',
      productName: 'bobbyfilm',
      copyright: 'Copyright © 2026 bobbyfilm',
      directories: { output },
    },
  });
} finally {
  /* the helpers the person has on this computer go back where they were, whether the build worked or not */
  for (const [aside, back] of moved) {
    try {
      renameSync(aside, back);
    } catch { /* it stays aside: the person still has it */ }
  }
}
console.log('NSIS repack done ->', output);
