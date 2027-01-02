/**
 * The command line the app installs with: what `bobbyfilm` is on a computer with the app, and what the agents that
 * work in it run. electron-builder leaves the app's own code in app.asar, which a Node of its own reads none of, so
 * the `bobbyfilm` package and the packages its CLI loads are copied out of the archive into resources/cli beside it
 * (scripts/release.mjs runs this in `afterPack` on Windows, before the installer is made: the files then go in the
 * installer, not only into win-unpacked). Two .cmd files go beside BobbyFilm.exe: `bobbyfilm`, which runs the CLI on
 * the Node the app ships with, and `seed-projects`, which puts the templates that ship into the project library.
 *
 * Paths in both are `%~dp0`'s: the app is packed where it is built, and installed where the person says.
 *
 * Usage: node scripts/extract-cli.mjs <win-unpacked>   (release.mjs passes electron-builder's appOutDir)
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** What the CLI loads at run time, as paths in app.asar. The rest of the package (its Editor, its library) comes along. */
export const WANT = Object.freeze([
  'node_modules/bobbyfilm/',
  'node_modules/playwright-core/',
  'node_modules/@mediapipe/',
  'node_modules/onnxruntime-web/',
]);

/**
 * app.asar's header as electron-builder writes it (electron/asar's format): a pickle whose JSON says where each file
 * is, then every file's bytes, one after another. A file the archive leaves out (`unpacked`: what the app's Node
 * reads) is in app.asar.unpacked beside it.
 * @param {string} asar
 * @returns {{ data: Buffer, start: number, entries: Map<string, { offset: number, size: number, unpacked: boolean, integrity?: { algorithm: string, hash: string } }> }}
 */
export function readAsar(asar) {
  const data = readFileSync(asar);
  /* 0: 4 (the size field's own size), 4: the header pickle's size, 8: the header's, 12: the JSON's */
  const headerSize = data.readUInt32LE(12);
  const header = JSON.parse(data.subarray(16, 16 + headerSize).toString('utf8'));
  const start = 8 + data.readUInt32LE(4);
  /** @type {Map<string, { offset: number, size: number, unpacked: boolean, integrity?: { algorithm: string, hash: string } }>} */
  const entries = new Map();
  const walk = (/** @type {any} */ node, /** @type {string} */ prefix) => {
    for (const [name, meta] of Object.entries(node.files ?? {})) {
      const path = `${prefix}${name}`;
      if (meta && typeof meta === 'object' && 'files' in meta) walk(meta, `${path}/`);
      else entries.set(path, { offset: Number(meta.offset ?? 0), size: Number(meta.size ?? 0), unpacked: Boolean(meta.unpacked), integrity: meta.integrity });
    }
  };
  walk(header, '');
  return { data, start, entries };
}

/**
 * Copies what the CLI runs out of `appOutDir`'s archive into its resources/cli, and writes the two .cmd files.
 * @param {string} appOutDir electron-builder's win-unpacked
 * @returns {{ files: number, bytes: number, cli: string }}
 */
export function extractCli(appOutDir) {
  const target = resolve(appOutDir);
  const resources = join(target, 'resources');
  const asar = join(resources, 'app.asar');
  const node = join(resources, 'runtime', 'node', 'node.exe');
  for (const [path, what] of [[asar, 'app.asar'], [node, 'the app\'s Node']]) {
    if (!existsSync(path)) throw new Error(`extract-cli: ${what} is not there: ${path}`);
  }

  const { data, start, entries } = readAsar(asar);
  const out = join(resources, 'cli');
  let files = 0;
  let bytes = 0;
  for (const [path, meta] of entries) {
    if (!WANT.some((prefix) => path.startsWith(prefix))) continue;
    const dest = join(out, ...path.split('/'));
    mkdirSync(dirname(dest), { recursive: true });
    if (meta.unpacked) {
      const from = join(resources, 'app.asar.unpacked', ...path.split('/'));
      if (!existsSync(from)) continue;
      copyFileSync(from, dest);
      bytes += statSync(from).size;
    } else {
      writeFileSync(dest, data.subarray(start + meta.offset, start + meta.offset + meta.size));
      bytes += meta.size;
    }
    files += 1;
  }

  const cli = join(out, 'node_modules', 'bobbyfilm', 'bin', 'bobbyfilm.mjs');
  if (!existsSync(cli)) throw new Error(`extract-cli: the CLI is not in the archive: ${cli}`);

  /* the Community address lives in one editable text file beside the command, so a copied install only needs that
     one line changed; a real environment variable still wins (checked first below) */
  const communityFile = join(target, 'community-url.txt');
  if (!existsSync(communityFile)) {
    const shipped = join(dirname(fileURLToPath(import.meta.url)), 'community-url.txt');
    if (existsSync(shipped)) copyFileSync(shipped, communityFile);
  }
  writeFileSync(join(target, 'bobbyfilm.cmd'), eol([
    '@echo off',
    'setlocal',
    'rem `bobbyfilm` on the Node the app ships with, ffmpeg and the browser beside it',
    'set "BOBBYFILM_CLI=%~dp0resources\\cli"',
    'set "PATH=%~dp0resources\\runtime\\node;%~dp0resources\\runtime\\ffmpeg;%PATH%"',
    'set "PLAYWRIGHT_BROWSERS_PATH=%~dp0resources\\runtime\\ms-playwright"',
    'rem Community address: a real env var wins; else the first http(s) line of community-url.txt',
    'if not defined BOBBYFILM_API_URL if exist "%~dp0community-url.txt" set /p BOBBYFILM_API_URL=<"%~dp0community-url.txt"',
    '"%~dp0resources\\runtime\\node\\node.exe" "%~dp0resources\\cli\\node_modules\\bobbyfilm\\bin\\bobbyfilm.mjs" %*',
    'exit /b %ERRORLEVEL%',
  ]), 'utf8');

  /* the templates that ship, into the project library: a project to open on a computer that has never been online */
  const seed = join(dirname(fileURLToPath(import.meta.url)), 'seed-projects.mjs');
  if (!existsSync(join(out, 'seed-projects.mjs')) && existsSync(seed)) copyFileSync(seed, join(out, 'seed-projects.mjs'));
  if (existsSync(join(out, 'seed-projects.mjs'))) {
    writeFileSync(join(target, 'seed-projects.cmd'), eol([
      '@echo off',
      'setlocal',
      'rem the templates that ship, into ~\\Videos\\BobbyFilm\\Projects (nothing kept there is overwritten)',
      '"%~dp0resources\\runtime\\node\\node.exe" "%~dp0resources\\cli\\seed-projects.mjs" %*',
      'pause',
    ]), 'utf8');
  }

  return { files, bytes, out, cli };
}

/** Windows reads both, and a .cmd written with LF alone runs its lines as one. @param {string[]} lines */
const eol = (lines) => `${lines.join('\r\n')}\r\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: node scripts/extract-cli.mjs <win-unpacked>');
    process.exit(2);
  }
  const { files, bytes, out } = extractCli(dir);
  console.log(`extract-cli: ${files} files / ${(bytes / 1024 / 1024).toFixed(1)} MB -> ${out}`);
}
