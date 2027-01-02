import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { uiFiles, uiHistory, verifyEditorUi, writeUiInstaller } from './editor-ui-upgrade.mjs';

const dir = 'node_modules/bobbyfilm/editor/ui/dist/';
const active = 'assets/main-aBcDe012.js', old = 'assets/chunk-oldXYZ12.js';
const hash = 'e'.repeat(64);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'bf-ui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const unpacked = join(root, 'resources/app.asar.unpacked', dir);
  const cli = join(root, 'resources/cli', dir);
  for (const base of [source, unpacked, cli]) {
    mkdirSync(join(base, 'assets'), { recursive: true });
    writeFileSync(join(base, 'index.html'), '<script src="/' + active + '"></script>');
    writeFileSync(join(base, active), 'bundled');
    writeFileSync(join(base, old), 'lazy');
  }
  const entries = new Map([...uiFiles(source)].map(([rel, h]) =>
    [dir + rel, { unpacked: true, integrity: { algorithm: 'SHA256', hash: h } }]));
  return { root, source, unpacked, cli, entries };
}

test('the release requires every UI asset, even one missing from both copies or omitted from the asar index', t => {
  const { root, source, unpacked, cli, entries } = fixture(t);
  const check = () => verifyEditorUi(root, source, entries);
  assert.equal(check().size, 3);
  const rel = dir + old, meta = entries.get(rel);
  entries.delete(rel);
  assert.throws(check, /app.asar/);
  entries.set(rel, meta);
  writeFileSync(join(cli, old), 'wrong');
  assert.throws(check, /changed UI asset in cli/);
  rmSync(join(cli, old)); rmSync(join(unpacked, old));
  assert.throws(check, /changed UI asset in app.asar.unpacked/);
  writeFileSync(join(cli, old), 'lazy'); writeFileSync(join(unpacked, old), 'lazy');
  writeFileSync(join(cli, 'assets/outdated.js'), 'unexpected');
  assert.throws(check, /extra UI assets/);
  rmSync(join(source, active));
  assert.throws(check, /Missing UI entry/);
});

test('the release refuses unresolved drive paths and missing stylesheet assets', t => {
  const { root, source, entries } = fixture(t);
  const css = join(source, 'assets/main-DdW3x1Wu.css');
  writeFileSync(css, '@font-face{src:url(../../../D:/linked/fonts/inter.woff2)}');
  assert.throws(() => verifyEditorUi(root, source, entries), /Local file URL/);
  writeFileSync(css, '@font-face{src:url("/assets/inter-missing1.woff2")}');
  assert.throws(() => verifyEditorUi(root, source, entries), /Missing asset referenced/);
});

test('the UI inventory rejects a redirected assets directory', t => {
  const { source } = fixture(t);
  symlinkSync(dirname(source), join(source, 'assets/redirect'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => uiFiles(source), /link|regular directory/);
});

test('compiled installer only names trusted retired assets, never active names, even on case-insensitive Windows', t => {
  const { root } = fixture(t);
  const current = new Map([[active, hash]]);
  const history = [active, active.toUpperCase().replace('ASSETS/', 'assets/').replace('.JS', '.js'), old, old].map(f => hash + '  ' + f).join('\r\n');
  const out = join(root, 'installer.nsh');
  const retired = writeUiInstaller(out, current, history);
  assert.deepEqual(retired, [{ file: old, digest: hash }]);
  const script = readFileSync(out, 'utf8');
  assert.ok(script.includes('!insertmacro BobbyFilmRetireAsset "chunk-oldXYZ12.js" "' + hash + '"'));
  assert.ok(!script.includes(active.slice(7)));
  assert.deepEqual(uiHistory(current, ''), []);
  for (const invalid of ['assets/../notes-12345678.js', 'assets/$.js', 'assets/a$0-12345678.js', 'C:/file.txt',
    'assets/js:other-12345678.js', 'assets/notes.txt', 'assets/x"-12345678.js', 'assets/xx\\y-12345678.js']) {
    assert.throws(() => uiHistory(current, hash + '  ' + invalid), /Invalid trusted/);
  }
  assert.throws(() => uiHistory(current, 'invalid  ' + old), /Invalid trusted/);
});
