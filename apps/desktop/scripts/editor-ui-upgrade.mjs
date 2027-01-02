/**
 * Only Vite's immutable UI assets are candidates for retirement. Compile exact relative names and digests
 * from reviewed release records into Setup, never from files in the user's installation. Packaging also
 * writes editor-ui.sha256 beside app.asar for inclusion in the next release's trusted history.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAsar } from './extract-cli.mjs';

const base = 'node_modules/bobbyfilm/editor/ui/dist/';
const packaged = ['app.asar.unpacked', 'cli'];
const immutable = /^assets\/[A-Za-z0-9_][A-Za-z0-9_.-]*-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/;
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const history = new URL('../build/editor-ui-history.sha256', import.meta.url);
const installer = new URL('../build/installer.nsh', import.meta.url);

export function uiFiles(dir) {
  const files = new Map();
  const walk = (folder, prefix) => {
    if (!lstatSync(folder).isDirectory()) throw new Error('UI directory is not a regular directory: ' + folder);
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = prefix + entry.name;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path, file + '/');
      else if (entry.isFile()) files.set(file, sha(path));
      else throw new Error('Unexpected link or special file in UI build: ' + file);
    }
  };
  walk(dir, '');
  return files;
}

/** Compare both copies against the actual build, so a missing chunk in both is an error too. */
export function verifyEditorUi(app, source, entries = readAsar(join(app, 'resources/app.asar')).entries) {
  const files = uiFiles(source);
  const html = readFileSync(join(source, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)=["']\.?\/?(assets\/[^"'?#]+)["']/g)].map(m => m[1]);
  if (!refs.some(f => f.endsWith('.js')) || refs.some(f => !files.has(f))) throw new Error('Missing UI entry asset referenced by index.html');
  // Vite can emit a successful build with unresolved font URLs when the dependency tree is
  // linked across Windows drives. A release may not contain the build machine's absolute paths.
  for (const name of files.keys()) {
    if (!name.endsWith('.css')) continue;
    const css = readFileSync(join(source, name), 'utf8');
    for (const [, url] of css.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) {
      if (/(?:^|[\\/])(?:[a-z]:[\\/]|file:)/i.test(url)) throw new Error('Local file URL in UI stylesheet: ' + name);
      if (url.startsWith('/assets/') && !files.has(url.slice(1).split(/[?#]/)[0]))
        throw new Error('Missing asset referenced by UI stylesheet: ' + name);
    }
  }
  for (const file of files.keys()) {
    const entry = entries.get(base + file);
    if (!entry?.unpacked || entry.integrity?.algorithm !== 'SHA256' || entry.integrity.hash !== files.get(file))
      throw new Error('UI asset does not match app.asar: ' + file);
  }
  for (const file of entries.keys()) {
    if (file.startsWith(base) && !files.has(file.slice(base.length))) throw new Error('Stale UI asset in app.asar: ' + file);
  }
  for (const copy of packaged) {
    const actual = uiFiles(join(app, 'resources', copy, base));
    for (const [file, hash] of files) {
      if (actual.get(file) !== hash) throw new Error('Missing or changed UI asset in ' + copy + ': ' + file);
    }
    if (actual.size !== files.size) throw new Error('Unexpected extra UI assets in ' + copy);
  }
  return files;
}

export function uiHistory(files, text) {
  const active = new Set([...files.keys()].map(name => name.toLowerCase()));
  const retired = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [, digest, file] = /^([a-f0-9]{64})  (.+)$/.exec(line) ?? [];
    // The same list is compiled as NSIS source. Never accept caller-controlled paths or script metacharacters.
    if (!digest || !immutable.test(file) || file.length > 200) throw new Error('Invalid trusted UI manifest record');
    if (!active.has(file.toLowerCase())) retired.add(line);
  }
  return [...retired].sort().map(line => ({ file: line.slice(66), digest: line.slice(0, 64) }));
}

/** The installer can also run over an old folder with a missing registry entry or uninstaller. */
export function writeUiInstaller(output, files, trusted = readFileSync(history, 'utf8')) {
  const records = uiHistory(files, trusted);
  const lines = records.map(({ file, digest }) =>
    '  !insertmacro BobbyFilmRetireAsset "' + file.slice('assets/'.length) + '" "' + digest + '"');
  writeFileSync(output, ['!macro BobbyFilmRetiredAssets', ...lines, '!macroend', readFileSync(installer, 'utf8')].join('\n'));
  return records;
}

export function prepareUiInstaller(app, source, output) {
  const files = verifyEditorUi(app, source);
  const manifest = [...files.keys()].filter(name => immutable.test(name)).sort().map(name => files.get(name) + '  ' + name);
  writeFileSync(join(app, 'resources/editor-ui.sha256'), manifest.join('\n') + '\n');
  const previous = process.env.BOBBYFILM_PREVIOUS_UI_MANIFEST;
  const extra = previous ? '\n' + readFileSync(previous, 'utf8') : '';
  return writeUiInstaller(output, files, readFileSync(history, 'utf8') + extra);
}
