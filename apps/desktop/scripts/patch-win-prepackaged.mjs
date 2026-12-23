// @ts-check
/**
 * Patch an already-built win-unpacked folder with the current source, rebuild the asar header's unpacked integrity
 * entries, regenerate resources/cli with extract-cli.mjs, and verify the package. Used when electron-builder's full
 * Windows pass is blocked by EPERM on this machine; every step is now in the repo instead of evidence scripts.
 *
 * Usage: node apps/desktop/scripts/patch-win-prepackaged.mjs [win-unpacked] [...changed-source-files]
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const stage = resolve(repo, 'apps/desktop/.release/win-x64/app');
const unpacked = resolve(process.argv[2] || join(repo, 'apps/desktop/.release/win-x64/out/win-unpacked'));
const resources = join(unpacked, 'resources');
const asarFile = join(resources, 'app.asar');
const asarUnpacked = join(resources, 'app.asar.unpacked');
const pkg = join(stage, 'node_modules/bobbyfilm');
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version;

const pnpm = join(repo, 'node_modules/.pnpm');
const asarPkg = readdirSync(pnpm).find((d) => d.startsWith('@electron+asar@'));
if (!asarPkg) throw new Error('@electron/asar not found in node_modules/.pnpm');
const req = createRequire(join(pnpm, asarPkg, 'node_modules/@electron/asar/index.js'));
const asar = req('./lib/asar.js');
const { Pickle } = req('./lib/pickle.js');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const fileEntry = (path) => {
  const buf = readFileSync(path);
  return { size: buf.length, unpacked: true, integrity: { algorithm: 'SHA256', hash: sha(buf), blockSize: 4194304, blocks: [sha(buf)] } };
};
const treeFromDir = (dir) => {
  const files = {};
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    files[name] = statSync(p).isDirectory() ? { files: treeFromDir(p) } : fileEntry(p);
  }
  return files;
};
const moveAsideAndCopy = (from, to) => {
  if (existsSync(to)) renameSync(to, `${to}.old-${Date.now()}`);
  cpSync(from, to, { recursive: true });
};

/* 1. rebuilt UI and shell dist */
moveAsideAndCopy(join(repo, 'packages/bobbyfilm/editor/ui/dist'), join(pkg, 'editor/ui/dist'));
cpSync(join(pkg, 'editor/ui/dist'), join(asarUnpacked, 'node_modules/bobbyfilm/editor/ui/dist'), { recursive: true });
moveAsideAndCopy(join(repo, 'apps/desktop/shell/dist'), join(stage, 'shell/dist'));
cpSync(join(stage, 'shell/dist'), join(asarUnpacked, 'shell/dist'), { recursive: true });

/* 2. changed source files, taken from git or passed explicitly */
const changed = process.argv.slice(3).filter((f) => /^(plugins|packages|apps)\//.test(f) && !f.includes('/dist/') && !f.includes('/test/'));
const copied = [];
for (const rel of changed) {
  const from = join(repo, rel);
  if (!existsSync(from) || !statSync(from).isFile()) continue;
  let inPkg = null;
  if (rel.startsWith('plugins/')) inPkg = rel;
  else if (rel.startsWith('packages/bobbyfilm/')) inPkg = rel.slice('packages/bobbyfilm/'.length);
  if (!inPkg) continue;
  const toStage = join(pkg, inPkg);
  const toUnpacked = join(asarUnpacked, 'node_modules/bobbyfilm', inPkg);
  cpSync(from, toStage);
  cpSync(from, toUnpacked);
  copied.push(inPkg.replace(/\\/g, '/'));
}

/* 3. versions in stage package.jsons */
for (const [p, rel] of [[join(stage, 'package.json'), 'package.json'], [join(pkg, 'package.json'), 'node_modules/bobbyfilm/package.json']]) {
  const j = JSON.parse(readFileSync(p, 'utf8'));
  j.version = version;
  writeFileSync(p, `${JSON.stringify(j, null, 2)}\n`, 'utf8');
}
cpSync(join(stage, 'package.json'), join(asarUnpacked, 'package.json'));
cpSync(join(pkg, 'package.json'), join(asarUnpacked, 'node_modules/bobbyfilm/package.json'));

/* 4. asar header: refresh integrity for every unpacked file we changed */
const raw = asar.getRawHeader(asarFile);
const header = JSON.parse(raw.headerString);
header.files.shell.files.dist = { files: treeFromDir(join(stage, 'shell/dist')) };
const bobby = header.files.node_modules.files.bobbyfilm;
bobby.files.editor.files.ui.files.dist = { files: treeFromDir(join(pkg, 'editor/ui/dist')) };
header.files['package.json'] = fileEntry(join(stage, 'package.json'));
bobby.files['package.json'] = fileEntry(join(pkg, 'package.json'));
for (const rel of copied) {
  const segs = rel.split('/');
  let cur = bobby;
  for (let i = 0; i < segs.length - 1; i++) cur = cur?.files?.[segs[i]];
  /* add new files too: an import from a packed server module fails if the entry is absent from the asar header */
  if (cur?.files) cur.files[segs.at(-1)] = fileEntry(join(asarUnpacked, 'node_modules/bobbyfilm', rel));
}
const pickle = new Pickle();
pickle.writeString(JSON.stringify(header));
const headerBuf = pickle.toBuffer();
const sizePickle = new Pickle();
sizePickle.writeUInt32(headerBuf.length);
const sizeBuf = sizePickle.toBuffer();
const fd = readFileSync(asarFile);
writeFileSync(asarFile, Buffer.concat([sizeBuf, headerBuf, fd.subarray(8 + raw.headerSize)]));
console.log(`patch-win-prepackaged: v${version}, ${copied.length} source files, header ${raw.headerSize} -> ${headerBuf.length}`);

/* 5. regenerate resources/cli from the patched asar (never leave a stale CLI behind) */
execFileSync(process.execPath, [join(here, 'extract-cli.mjs'), unpacked], { stdio: 'inherit' });
execFileSync(process.execPath, [join(here, 'verify-package.mjs'), unpacked], { stdio: 'inherit' });
