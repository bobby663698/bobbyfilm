// Make the v1.9.5 NSIS installer directly from the already-built win-unpacked (10:51),
// skipping Vite/npm pack when a later full rebuild hit a Windows rename EPERM on out\win-unpacked.
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = 'D:/bobbyfilm';
const desktop = join(root, 'apps/desktop');
const require = createRequire(join(desktop, 'scripts/release.mjs'));
const electronVersion = require('electron/package.json').version;
const builder = require('electron-builder');

const prepackaged = join(desktop, '.release/win-x64/out/win-unpacked');
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
process.env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';

await builder.build({
  projectDir: join(desktop, '.release/win-x64/app'),
  prepackaged,
  publish: 'never',
  win: ['nsis'],
  x64: true,
  config: {
    directories: { output: 'D:/bobbyfilm-accept/next/bf53-r1/release-v2.0.0' },
    win: {
      icon: join(desktop, 'build/icon.ico'),
      signAndEditExecutable: false,
      artifactName: 'bobbyfilm-Setup-${arch}.${ext}',
    },
    nsis: {
      include: join(desktop, 'build/installer.nsh'),
      preCompressedFileExtensions: null,
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      perMachine: false,
      installerIcon: join(desktop, 'build/icon.ico'),
      uninstallerIcon: join(desktop, 'build/icon.ico'),
      shortcutName: 'bobbyfilm',
      deleteAppDataOnUninstall: false,
      artifactName: 'bobbyfilm-Setup-${arch}.${ext}',
    },
    appId: 'com.bobbyfilm.desktop',
    productName: 'bobbyfilm',
    copyright: 'Copyright © 2026 bobbyfilm',
    electronVersion,
    asar: true,
  },
});
console.log('NSIS_DONE');
