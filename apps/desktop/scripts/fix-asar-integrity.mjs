// @ts-check
/** Update the ELECTRONASAR INTEGRITY resource in bobbyfilm.exe for a replaced app.asar. */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const require = createRequire(join(repo, 'apps/desktop/scripts/release.mjs'));
const pnpm = join(repo, 'node_modules/.pnpm');
const found = readdirSync(pnpm).find((d) => d.startsWith('app-builder-lib@'));
if (!found) throw new Error('app-builder-lib not found in node_modules/.pnpm');
const lib = join(pnpm, found, 'node_modules/app-builder-lib/out');
const { readAsarHeader } = require(`${lib}/asar/asar.js`);
const { addWinAsarIntegrity } = require(`${lib}/electron/electronWin.js`);

const root = resolve(process.argv[2] || join(repo, 'apps/desktop/.release/win-x64/out/win-unpacked'));
const { header } = await readAsarHeader(`${root}/resources/app.asar`);
const hash = createHash('sha256').update(header).digest('hex');
await addWinAsarIntegrity(`${root}/bobbyfilm.exe`, { 'resources/app.asar': { algorithm: 'SHA256', hash } });
console.log('fix-asar-integrity: OK', hash);
