import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { extractCli, readAsar } from './extract-cli.mjs';

/**
 * An app.asar as electron-builder writes one: a pickle naming each file, its size and where it is, then the bytes
 * (`unpacked` files are only named: they sit in app.asar.unpacked).
 * @param {{ path: string, content: string, unpacked?: boolean }[]} files
 */
function asarOf(files) {
  /** @type {{ files: Record<string, any> }} */
  const header = { files: {} };
  /** @type {Buffer[]} */
  const blobs = [];
  let offset = 0;
  for (const { path, content, unpacked } of files) {
    const parts = path.split('/');
    let node = header;
    for (const part of parts.slice(0, -1)) node = (node.files[part] ??= { files: {} });
    const bytes = Buffer.from(content, 'utf8');
    node.files[parts.at(-1)] = unpacked
      ? { size: bytes.length, unpacked: true }
      : { size: bytes.length, offset: String(offset) };
    if (!unpacked) { offset += bytes.length; blobs.push(bytes); }
  }
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)]);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + padded.length, 4);
  head.writeUInt32LE(4 + padded.length, 8);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, padded, ...blobs]);
}

test('an archive is read as electron-builder wrote it: each file\'s bytes, and those it left unpacked', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-extract-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'app.asar');
  await writeFile(file, asarOf([
    { path: 'package.json', content: '{"main":"src/main.mjs"}' },
    { path: 'node_modules/bobbyfilm/bin/bobbyfilm.mjs', content: 'console.log(1)' },
    { path: 'resources/native.node', content: 'native', unpacked: true },
  ]));
  const { data, start, entries } = readAsar(file);
  const cli = entries.get('node_modules/bobbyfilm/bin/bobbyfilm.mjs');
  assert.ok(cli && !cli.unpacked);
  assert.equal(data.subarray(start + cli.offset, start + cli.offset + cli.size).toString('utf8'), 'console.log(1)');
  assert.equal(entries.get('resources/native.node')?.unpacked, true);
  assert.equal(entries.get('package.json')?.size, Buffer.byteLength('{"main":"src/main.mjs"}'));
});

test('the CLI and what it loads are copied out of app.asar, and both .cmd files run it beside the program', async (t) => {
  const app = await mkdtemp(join(tmpdir(), 'bf-extract-cli-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  const put = async (/** @type {string} */ path, /** @type {string} */ content) => {
    const at = join(app, ...path.split('/'));
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, content);
  };
  await put('resources/app.asar', asarOf([
    { path: 'node_modules/bobbyfilm/bin/bobbyfilm.mjs', content: 'cli' },
    { path: 'node_modules/bobbyfilm/package.json', content: '{"bin":{"bobbyfilm":"bin/bobbyfilm.mjs"}}' },
    { path: 'node_modules/playwright-core/index.js', content: 'pw' },
    { path: 'node_modules/@mediapipe/tasks/x.js', content: 'mp' },
    { path: 'node_modules/onnxruntime-web/y.js', content: 'ort' },
    { path: 'node_modules/typescript/lib/typescript.js', content: 'not for the CLI' },
    { path: 'src/main.mjs', content: 'main' },
  ]));
  await put('resources/app.asar.unpacked/node_modules/playwright-core/native.bin', 'native');
  await put('resources/runtime/node/node.exe', 'node');

  /* the packaged Node decides whether there is a CLI at all: app.asar alone is not an app the command runs in */
  await rm(join(app, 'resources/runtime/node/node.exe'));
  assert.throws(() => extractCli(app), /the app's Node/);
  await put('resources/runtime/node/node.exe', 'node');

  const { files, bytes } = extractCli(app);
  const read = (/** @type {string} */ rel) => readFile(join(app, 'resources', ...rel.split('/')), 'utf8');
  assert.equal(await read('cli/node_modules/bobbyfilm/bin/bobbyfilm.mjs'), 'cli');
  assert.equal(await read('cli/node_modules/playwright-core/index.js'), 'pw');
  assert.equal(await read('cli/node_modules/@mediapipe/tasks/x.js'), 'mp');
  assert.equal(await read('cli/node_modules/onnxruntime-web/y.js'), 'ort');
  assert.equal(await read('cli/seed-projects.mjs').then((s) => s.includes('templates')), true);
  assert.ok(!existsSync(join(app, 'resources', 'cli', 'node_modules', 'typescript')));
  assert.ok(!existsSync(join(app, 'resources', 'cli', 'src')));
  assert.ok(files >= 5 && bytes >= 5);

  /* both files name the program by %~dp0: the folder is packed where it is built, installed where the person says */
  const cmd = await readFile(join(app, 'bobbyfilm.cmd'), 'utf8');
  assert.ok(cmd.includes('"%~dp0resources\\runtime\\node\\node.exe" "%~dp0resources\\cli\\node_modules\\bobbyfilm\\bin\\bobbyfilm.mjs" %*'));
  assert.ok(cmd.includes('set "PLAYWRIGHT_BROWSERS_PATH=%~dp0resources\\runtime\\ms-playwright"'));
  assert.match(cmd, /\r\n/);
  assert.doesNotMatch(cmd, /[A-Za-z]:\\/);
  const seed = await readFile(join(app, 'seed-projects.cmd'), 'utf8');
  assert.ok(seed.includes('"%~dp0resources\\cli\\seed-projects.mjs" %*'));
  assert.ok(!seed.includes('"%~dp0" %*'), 'a trailing-backslash %~dp0 breaks node arg parsing');
  assert.ok(existsSync(join(app, 'seed-projects.cmd')));
});
