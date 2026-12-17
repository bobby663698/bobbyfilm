import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startEditor } from './server.mjs';

test("Editor lists BobbyFilm's own skills first, in their order, installed, and only turned off", async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-core-skills-'));
  const variables = { BOBBYFILM_HOME: join(root, 'home'), BOBBYFILM_SHARED_HOME: join(root, 'shared'), BOBBYFILM_LIBRARY: join(root, 'library'), BOBBYFILM_SKILLS: join(root, 'mine') };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  mkdirSync(variables.BOBBYFILM_HOME);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const editor = await startEditor({ port: 0, openBrowser: () => {} });
  t.after(() => editor.close());
  const api = (path, { method = 'GET', body } = {}) => fetch(editor.origin + path, {
    method, headers: { 'x-editor-key': editor.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const listed = async () => (await (await api('/api/skills')).json()).skills;
  const skills = await listed();
  const core = skills.filter((s) => s.core);
  assert.deepEqual(core.map((s) => [s.uid, s.as, s.installed]), [
    ['bobbyfilm/film', 'bobbyfilm-film', true], ['bobbyfilm/cut', 'bobbyfilm-cut', true], ['bobbyfilm/media', 'bobbyfilm-media', true],
    ['bobbyfilm/canvas', 'bobbyfilm-canvas', true], ['bobbyfilm/browser', 'bobbyfilm-browser', true], ['bobbyfilm/blender', undefined, true], ['bobbyfilm/davinci-resolve', undefined, true],
  ]);
  assert.equal(core[0].shown.title['zh-CN'], '影片');
  assert.deepEqual(skills.slice(0, core.length), core, 'BobbyFilm’s own skills precede the library’s');
  /* a skill whose plugin is off is listed without an agent command, as its plugin's, until the plugin is on again */
  assert.equal((await api('/api/plugins/canvas', { method: 'PUT', body: { on: false } })).status, 200);
  assert.deepEqual((await listed()).filter((s) => s.core).map((s) => [s.uid, s.as, s.off, s.plugin]).find((e) => e[0] === 'bobbyfilm/canvas'), ['bobbyfilm/canvas', undefined, true, 'canvas']);
  assert.equal((await api('/api/plugins/canvas', { method: 'PUT', body: { on: true } })).status, 200);
  assert.equal((await api('/api/skills/bobbyfilm%2Fcanvas/on', { method: 'PUT', body: { on: false } })).status, 200);
  assert.equal((await listed()).find((s) => s.uid === 'bobbyfilm/canvas').off, true);
  assert.equal((await api('/api/skills/bobbyfilm%2Fcanvas/installed', { method: 'PUT', body: { installed: false } })).status, 404, 'never uninstalled');
  assert.equal((await api('/api/skills/bobbyfilm%2Fcanvas', { method: 'DELETE' })).status, 404, 'never removed');
});
