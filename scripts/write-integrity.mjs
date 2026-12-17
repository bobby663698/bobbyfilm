/**
 * Writes the hash of an app's asar header into the program beside it, the way Electron's asar integrity checks it
 * when the app starts.
 *
 *   node write-integrity.mjs <app-folder>
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const asar = require('D:/bobbyfilm/node_modules/.pnpm/@electron+asar@3.4.1/node_modules/@electron/asar');
const { addWinAsarIntegrity } = require('D:/bobbyfilm/node_modules/.pnpm/app-builder-lib@26.15.3_dmg-builder@26.15.3_electron-builder-squirrel-windows@26.15.3/node_modules/app-builder-lib/out/electron/electronWin.js');

const appFolder = process.argv[2];
const asarPath = join(appFolder, 'resources', 'app.asar');
const hash = createHash('sha256').update(asar.getRawHeader(asarPath).headerString).digest('hex');

const exeName = readdirSync(appFolder).find((n) => n.toLowerCase().endsWith('.exe') && !n.toLowerCase().startsWith('uninstall'));
if (!exeName) throw new Error('no program beside the asar');
const exePath = join(appFolder, exeName);
await addWinAsarIntegrity(exePath, { 'resources/app.asar': { algorithm: 'SHA256', hash } });
console.log(`${exeName}: the hash of the header is ${hash}`);
