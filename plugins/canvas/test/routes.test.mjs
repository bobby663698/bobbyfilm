// The canvas's routes are its plugin's (server.mjs, under /api/plugins/canvas/) and answer while it is on, as its
// workbench shows, its skill is given and its command runs: turned off, the project's board and the agent's way to it
// are not there (404); turned on again, they answer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'bf-canvas-routes-')));
process.env.BOBBYFILM_HOME = join(scratch, 'home');
process.env.BOBBYFILM_SHARED_HOME = join(scratch, 'shared');
process.env.BOBBYFILM_LIBRARY = join(scratch, 'library');
process.env.BOBBYFILM_SKILLS = join(scratch, 'Skills');
process.env.BOBBYFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const film = join(process.env.BOBBYFILM_LIBRARY, 'Board');
mkdirSync(film, { recursive: true });
writeFileSync(join(film, 'bobbyfilm.html'), '<!doctype html><html><head></head><body></body></html>\n');
const { setPluginOn } = await import('bobbyfilm/plugins');
const { startEditor } = await import('bobbyfilm/server');

test('the canvas\'s routes answer while its plugin is on', { timeout: 60_000 }, async (t) => {
  /* Expose only this test's Editor via the scratch run.json so CLI actions never spawn a detached server. */
  const editor = await startEditor({ port: 0, advertise: true, openBrowser: () => {} });
  t.after(() => editor.close());
  const call = (path, { method = 'GET', body } = {}) => fetch(`${editor.origin}/api/${path}`, {
    method, headers: { 'x-editor-key': editor.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const { projects } = await (await call('projects')).json();
  const project = projects.find((p) => p.path === film);
  assert.ok(project);
  const board = `plugins/canvas/projects/${project.id}/boards/main`;
  assert.equal((await call(board)).status, 200, 'on, as BobbyFilm comes');
  setPluginOn('canvas', false);
  for (const path of [board, `plugins/canvas/projects/${project.id}/boards`, `plugins/canvas/projects/${project.id}/made`]) {
    assert.equal((await call(path)).status, 404, path);
  }
  assert.equal((await call('plugins/canvas/agent', { method: 'POST', body: { folder: film, ops: [] } })).status, 404, 'nor the agent\'s way to it');
  assert.equal((await call('plugins/canvas/templates')).status, 404);
  /* the project's other routes answer as ever */
  assert.equal((await call(`projects/${project.id}`)).status, 200);
  setPluginOn('canvas', true);
  assert.equal((await call(board)).status, 200);
  /* an agent's steps, through the plugin's route, as `bobbyfilm canvas` sends them */
  const steps = await (await call('plugins/canvas/agent', { method: 'POST', body: { folder: film, ops: [{ op: 'add', kind: 'note', text: 'dawn' }] } })).json();
  assert.equal(steps.ok, true);
  assert.equal((await (await call(board)).json()).nodes[0].text, 'dawn');
  /* Exercise the CLI entry point, including the optional board argument, against this isolated Editor. */
  const { read, apply } = await import('../actions.mjs');
  const context = { project: film, cwd: film, say(line) { assert.fail('Expected the test Editor to be reused: ' + line); } };
  const { data } = await read({}, context);
  assert.equal(data.board, 'main');
  const edit = [{ op: 'set', id: data.nodes[0].id, text: 'noon' }];
  const missing = await apply({ steps: edit }, context);
  assert.equal(missing.ok, false);
  assert.match(missing.lines.join(' '), /--base/);
  assert.equal((await read({}, context)).data.rev, data.rev);
  const accepted = await apply({ steps: edit, board: data.board, base: data.rev }, context);
  assert.equal(accepted.ok, true);
  assert.notEqual(accepted.data.rev, data.rev);
  const stale = await apply({ steps: [{ ...edit[0], text: 'dusk' }], base: data.rev }, context);
  assert.equal(stale.ok, false);
  assert.equal(stale.data.conflict, true);
  assert.equal((await (await call(board)).json()).nodes[0].text, 'noon');
  const extra = await (await call(`plugins/canvas/projects/${project.id}/boards`, { method: 'POST', body: { name: 'Extra' } })).json();
  const path = `plugins/canvas/projects/${project.id}/boards/${extra.id}`;
  assert.equal((await call(path, { method: 'DELETE' })).status, 409);
  const renamed = await (await call(path, { method: 'PATCH', body: { name: 'Mine', base: extra.rev } })).json();
  assert.notEqual(renamed.rev, extra.rev);
  assert.equal((await call(`${path}?base=${encodeURIComponent(extra.rev)}`, { method: 'DELETE' })).status, 409);
  assert.equal((await call(`${path}?base=${encodeURIComponent(renamed.rev)}`, { method: 'DELETE' })).status, 200);
});
