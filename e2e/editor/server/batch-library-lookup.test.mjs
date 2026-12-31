import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'bf-batch-registration-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
function isolate() {
  const at = mkdtempSync(join(scratch, 'case-'));
  for (const name of ['HOME', 'LIBRARY', 'SHARED_HOME', 'USER_DATA', 'EXPORTS', 'SAVED', 'TRASH_DIR']) {
    process.env['BOBBYFILM_' + name] = join(at, name);
    mkdirSync(join(at, name));
  }
  return { library: join(at, 'LIBRARY'), state: join(at, 'HOME', 'editor.json'), at };
}
isolate();
process.env.BOBBYFILM_PLUGINS = fileURLToPath(new URL('../../../plugins/', import.meta.url));
const { startEditor } = await import('../../../packages/bobbyfilm/editor/server/server.mjs');
const { projectById, openProject, readState } = await import('../../../packages/bobbyfilm/editor/server/projects.mjs');
function mark(path, id) {
  mkdirSync(join(path, '.bobbyfilm'), { recursive: true });
  writeFileSync(join(path, '.bobbyfilm', 'id'), id + '\n');
  return path;
}
const lookup = (id) => projectById(id, { discover: true });
const missing = (id) => assert.rejects(lookup(id), { status: 404 });

test('batch POST resolves migrated ids before any list request, without starting a render', async () => {
  const { library, state } = isolate();
  const first = mark(join(library, 'migrated'), '8MSvsNJp8P9M');
  writeFileSync(join(first, 'bobbyfilm.html'), '<!doctype html><html><body><section></section></body></html>');
  mark(join(library, 'sentinel'), 'waitForFilm');
  const editor = await startEditor({ port: 0, advertise: false, indexMedia: false, openBrowser: () => {} });
  try {
    assert.equal(existsSync(state), false);
    const post = async (ids) => {
      const r = await fetch(editor.origin + '/api/plugins/film/batches', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-editor-key': editor.key },
        body: JSON.stringify({ preset: 'hd', targets: ids.map(id => ({ id, name: 'ignored' })) }),
      });
      const body = await r.json();
      return [r.status, body.code, body.error];
    };
    // The second project deliberately has no film, so both ids must resolve but no export can start.
    const reply = await post(['8MSvsNJp8P9M', 'waitForFilm']);
    assert.deepEqual(reply.slice(0, 2), [409, 'no-film'], JSON.stringify(reply));
    assert.match(reply[2], /sentinel/);
    assert.equal((await projectById('8MSvsNJp8P9M')).path, first);
    assert.deepEqual((await post(['unknown01'])).slice(0, 2), [404, 'project-missing']);
    const renamed = join(library, 'renamed');
    renameSync(first, renamed);
    assert.deepEqual((await post(['8MSvsNJp8P9M', 'waitForFilm'])).slice(0, 2), [409, 'no-film']);
    assert.equal((await projectById('8MSvsNJp8P9M')).path, renamed);
  } finally { await editor.close(); }
});

test('concurrent lookups preserve other registrations and only bind unambiguous ids inside the library', { timeout: 15000 }, async () => {
  const { library, at, state } = isolate();
  const valid = await openProject(join(at, 'external-registered'));
  const old = await openProject(join(library, 'before'));
  const moved = join(library, 'after');
  renameSync(old.path, moved);
  mark(old.path, 'differentId');
  const ids = ['firstId', 'secondId', old.id];
  const paths = [mark(join(library, 'a'), ids[0]), mark(join(library, 'b'), ids[1]), moved];
  const found = await Promise.all(Array.from({ length: 24 }, (_, n) => lookup(ids[n % ids.length])));
  assert.deepEqual(found.map(p => p.path), found.map((_, n) => paths[n % paths.length]));
  assert.equal((await lookup(valid.id)).path, valid.path);
  const entries = (await readState()).recent;
  for (const id of ids) assert.equal(entries.filter(p => p.id === id).length, 1);
  assert.equal(new Set(entries.map(p => p.path)).size, entries.length);
  assert.equal(readFileSync(join(old.path, '.bobbyfilm/id'), 'utf8'), 'differentId\n');
  assert.equal(existsSync(join(moved, '.bobbyfilm/id')), true);
  const snapshot = readFileSync(state);
  const dup = [mark(join(library, 'copy A'), 'ambiguous'), mark(join(library, 'copy B'), 'ambiguous')];
  mark(join(library, '.hidden'), 'hiddenId');
  mark(join(at, 'external'), 'externalId');
  mark(join(library, 'nested', 'deeper'), 'nestedId');
  const linked = mark(join(at, 'linked'), 'linkedId');
  symlinkSync(linked, join(library, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  mkdirSync(join(library, 'redirect'));
  symlinkSync(join(linked, '.bobbyfilm'), join(library, 'redirect', '.bobbyfilm'), process.platform === 'win32' ? 'junction' : 'dir');
  await Promise.all(['ambiguous', 'hiddenId', 'externalId', 'nestedId', 'linkedId', '../a', 'unknownId'].map(missing));
  for (const folder of dup) assert.equal(readFileSync(join(folder, '.bobbyfilm/id'), 'utf8'), 'ambiguous\n');
  assert.deepEqual(readFileSync(state), snapshot);
  mark(join(library, 'late'), 'unknownId');
  assert.equal((await lookup('unknownId')).path, join(library, 'late'), 'a miss must not poison later requests');
});

test('missing original has no fallback by name or path, and an ordinary lookup remains passive', async () => {
  const { library, at, state } = isolate();
  const old = await openProject(join(library, 'same name'));
  renameSync(old.path, join(at, 'outside'));
  mark(old.path, 'replacementId');
  const snapshot = readFileSync(state);
  await missing(old.id);
  assert.deepEqual(readFileSync(state), snapshot);
  await assert.rejects(projectById('replacementId'), { status: 404 });
});
