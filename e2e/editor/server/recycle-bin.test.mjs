import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { listProjects, openProject } from '../../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../../packages/bobbyfilm/editor/server/server.mjs';

test('a deleted project goes to BobbyFilm’s recycle bin, comes back where it was, and goes for good only when asked', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-recycle-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR'];
  const before = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names.slice(0, 4)) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  /* no trash folder named: the bin itself is what is tested. Only projects are deleted here: anything else deleted goes
     to the system's own trash (trash.test.mjs), which would be this computer's */
  delete process.env.BOBBYFILM_TRASH_DIR;
  let editor;
  try {
    const made = async (name) => {
      const root = join(process.env.BOBBYFILM_LIBRARY, name);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      return { root, project: await openProject(root) };
    };
    const short = await made('Short'), second = await made('Second');
    editor = await startEditor({ port: 0, openBrowser: () => {} });
    const call = async (path, method = 'GET', body, expected = 200) => {
      const response = await fetch(`${editor.origin}/api/${path}`, { method, headers: { 'x-editor-key': editor.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const value = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(value)}`);
      return value;
    };
    const listed = async (root) => (await listProjects()).find((p) => !p.missing && existsSync(p.path) && realpathSync(p.path) === realpathSync(root));
    await call(`projects/${short.project.id}`, 'DELETE');
    assert.equal(existsSync(short.root), false);
    let { items } = await call('recycle');
    assert.deepEqual(items.map((i) => [i.name, i.kind]), [['Short', 'project']]);
    /* put back: the project where it was, listed again */
    const { restored } = await call('recycle/restore', 'POST', { ids: items.map((i) => i.id) });
    assert.equal(restored.length, 1);
    assert.match(await readFile(join(short.root, 'bobbyfilm.html'), 'utf8'), /<html/i);
    assert.ok(await listed(short.root), 'the project is listed again');
    assert.deepEqual((await call('recycle')).items, []);
    /* for good: one, then all */
    await call(`projects/${(await listed(short.root)).id}`, 'DELETE');
    await call(`projects/${second.project.id}`, 'DELETE');
    ({ items } = await call('recycle'));
    assert.deepEqual(items.map((i) => i.kind), ['project', 'project']);
    await call('recycle/delete', 'POST', { ids: [items[0].id] });
    assert.equal((await call('recycle')).items.length, 1);
    await call('recycle/delete', 'POST', { ids: ['../x'] }, 400);
    await call('recycle/empty', 'POST', {});
    assert.deepEqual((await call('recycle')).items, []);
    assert.equal(existsSync(short.root) || existsSync(second.root), false);
  } finally {
    await editor?.close();
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
