// @ts-check
/**
 * Release gate: check that every copy of the app inside a packed Windows build actually came from the same version and
 * the same UI/i18n build. v1.9.7 shipped with resources/cli still at v1.9.6 because only the asar and unpacked files
 * were patched; run this before making Setup or a zip.
 *
 * Usage: node apps/desktop/scripts/verify-package.mjs [win-unpacked]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAsar } from './extract-cli.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const target = resolve(process.argv[2] ?? join(repo, 'apps/desktop/.release/win-x64/out/win-unpacked'));
const resources = join(target, 'resources');
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version;
const pkgVersion = JSON.parse(readFileSync(join(repo, 'packages/bobbyfilm/package.json'), 'utf8')).version;
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const problems = [];
const check = (ok, message) => { if (!ok) problems.push(message); };

check(version === pkgVersion, `desktop ${version} != bobbyfilm ${pkgVersion}`);
for (const [label, file] of [
  ['unpacked', join(resources, 'app.asar.unpacked/node_modules/bobbyfilm/package.json')],
  ['cli', join(resources, 'cli/node_modules/bobbyfilm/package.json')],
]) {
  check(existsSync(file), `${label} package.json missing`);
  if (existsSync(file)) {
    const got = JSON.parse(readFileSync(file, 'utf8')).version;
    check(got === version, `${label} version ${got} != ${version}`);
  }
}

const asar = join(resources, 'app.asar');
check(existsSync(asar), 'app.asar missing');
if (existsSync(asar)) {
  const { entries } = readAsar(asar);
  check(entries.has('shell/dist/index.html'), 'app.asar has no shell/dist/index.html');
  check(entries.has('node_modules/bobbyfilm/package.json'), 'app.asar has no bobbyfilm package.json');
  /* a packed server.mjs imports relative modules from the asar header; a new file missing there breaks the whole plugin */
  const serverSrc = readFileSync(join(repo, 'plugins/film/server.mjs'), 'utf8');
  for (const [, rel] of serverSrc.matchAll(/(?:from|import)\s+['"](\.\/[^'"]+\.mjs)['"]/g)) {
    const entry = `node_modules/bobbyfilm/plugins/film/${rel.slice(2)}`;
    check(entries.has(entry), `app.asar header missing imported module ${entry}`);
  }
}

const builtShell = join(repo, 'apps/desktop/shell/dist/index.html');
const packedShell = join(resources, 'app.asar.unpacked/shell/dist/index.html');
check(existsSync(builtShell), 'source shell/dist/index.html missing');
check(existsSync(packedShell), 'packed shell/dist/index.html missing');
if (existsSync(builtShell) && existsSync(packedShell)) {
  check(hash(builtShell) === hash(packedShell), 'packed shell/dist/index.html does not match the source build');
}

const intro = JSON.parse(readFileSync(join(repo, 'plugins/cut/i18n/zh-CN.json'), 'utf8')).capability.intro;
const marker = intro.slice(0, 12);
const assets = join(resources, 'app.asar.unpacked/shell/dist/assets');
const found = existsSync(assets) && readdirSync(assets).some((f) => f.endsWith('.js') && readFileSync(join(assets, f), 'utf8').includes(marker));
check(found, 'packed shell assets do not contain the current capability intro');

const exe = join(target, 'bobbyfilm.exe');
check(existsSync(exe), 'bobbyfilm.exe missing');

if (problems.length) {
  console.error(`verify-package: FAIL (${problems.length})\n  - ${problems.join('\n  - ')}`);
  process.exitCode = 1;
} else {
  console.log(`verify-package: OK (v${version}, asar/unpacked/cli/shell/i18n all match)`);
}
