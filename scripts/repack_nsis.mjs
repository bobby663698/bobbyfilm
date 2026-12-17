/* Repackage an already-built win-unpacked tree into a NSIS installer, without rebuilding
   the app or downloading any runtime. Used to refresh a released installer when only a
   packaged-outside-asar resource (e.g. community-proxy.mjs) changed. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const source = process.argv[2];            // win-unpacked dir (with app.asar + resources)
const output = process.argv[3];            // where to write the Setup exe
if (!source || !output) {
  console.error('usage: node repack_nsis.mjs <win-unpacked-dir> <out-dir>');
  process.exit(2);
}

process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
const builder = require(resolve(desktop, 'node_modules/electron-builder'));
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
console.log('NSIS repack done ->', output);
