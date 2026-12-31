#!/usr/bin/env node
/**
 * Everything that is checked before a release is checked here, in one place: the words of the interface, the
 * features the document says there are, the app's own leftovers (timers, temporary folders), the community
 * without the upstream, the package that is published, and the two checks the README promises.
 *
 *   node scripts/check-all.mjs            everything that does not need the network
 *   node scripts/check-all.mjs --full     also the pages of a running app (needs --remote-debugging-port=9222)
 *
 * Exit 0 when everything passes, 1 otherwise.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/* Installed candidates may supply BOBBYFILM_RELEASE_ZIP, BOBBYFILM_RELEASE_DIR, BOBBYFILM_CDP and BOBBYFILM_COMMUNITY_CHECK. */
const FULL = process.argv.includes('--full');

/** What is checked, and how it is run. */
const CHECKS = [
  ['the words of the interface', ['node', ['--experimental-strip-types', 'scripts/check-i18n.mjs']]],
  ['the words the interface asks for', ['node', ['--experimental-strip-types', 'scripts/check-i18n-used.mjs']]],
  ['the words are in their own language', ['python', ['scripts/check-i18n-language.py']]],
  ['the features the document says', ['python', ['scripts/check-features.py']]],
  ['what the app leaves behind', ['node', ['scripts/audit-runtime.mjs', ROOT]]],
  ['the community without the upstream', ['python', ['scripts/check_community_offline.py']]],
  ['the package that is published', ['python', ['scripts/verify_package.py', ...(process.env.BOBBYFILM_RELEASE_ZIP ? [process.env.BOBBYFILM_RELEASE_ZIP] : [])]]],
  ['what the README promises (the app)', ['python', ['verify_app.py', '.']]],
  ['what the README promises (the features)', ['python', ['verify_features.py', '.']]],
  ['the app as it is made', ['node', ['scripts/verify_release.mjs', ...(process.env.BOBBYFILM_INSTALL ? ['--install', process.env.BOBBYFILM_INSTALL] : [])]]],
];

let failed = 0;
for (const [name, [bin, args]] of CHECKS) {
  const r = spawnSync(bin, args, { cwd: ROOT, encoding: 'utf8', timeout: 600_000 });
  const ok = r.status === 0;
  const tail = String(r.stdout ?? '').trim().split('\n').filter(Boolean).slice(-1)[0] ?? '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${tail ? ` — ${tail.slice(0, 90)}` : ''}`);
  if (!ok) {
    failed += 1;
    const out = String(r.stdout ?? '') + String(r.stderr ?? '');
    for (const line of out.split('\n').filter((l) => /FAIL|Error|error/.test(l)).slice(0, 6)) {
      console.log(`        ${line.slice(0, 150)}`);
    }
  }
}

if (FULL) {
  const r = spawnSync('node', ['--experimental-strip-types', 'scripts/verify_release.mjs', '--pages',
    ...(process.env.BOBBYFILM_INSTALL ? ['--install', process.env.BOBBYFILM_INSTALL] : [])], {
    cwd: ROOT, encoding: 'utf8', timeout: 600_000,
  });
  const ok = r.status === 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  the pages of the running app`);
  if (!ok) failed += 1;
}

console.log();
console.log(failed === 0 ? 'everything passes' : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
