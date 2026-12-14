import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* A Editor of its own, with a folder of BobbyFilm's plugins made here (src/plugins.mjs reads it as it loads) holding
   one plugin that brings server code: a note kept in a project's file */
const scratch = mkdtempSync(join(tmpdir(), 'bf-plugin-servers-'));
for (const [name, at] of [['BOBBYFILM_HOME', 'home'], ['BOBBYFILM_SHARED_HOME', 'home'], ['BOBBYFILM_LIBRARY', 'library'], ['BOBBYFILM_EXPORTS', 'exports'],
  ['BOBBYFILM_SKILLS', 'skills'], ['BOBBYFILM_TRASH_DIR', 'trash'], ['BOBBYFILM_PLUGINS', 'plugins']]) {
  process.env[name] = join(scratch, at);
  mkdirSync(process.env[name], { recursive: true });
}
const plugin = join(scratch, 'plugins', 'example-api');
mkdirSync(plugin);
writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'example-api', extensions: { 'dev.bobbyfilm': { title: { en: 'Example API' }, about: 'an example', on: true } } }));
writeFileSync(join(plugin, 'server.mjs'), `
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
const NOTE = 'notes/example.txt';
export default (editor) => ({
  'GET /projects/:project/note': async ({ params }) => {
    const { path } = await editor.project(params.project);
    return { text: await readFile(editor.readable(path, NOTE), 'utf8').catch(() => ''), plugin: editor.id };
  },
  'POST /projects/:project/note': async ({ req, params }) => {
    const { path } = await editor.project(params.project);
    const { text, file = NOTE } = await editor.readJson(req);
    if (typeof text !== 'string') throw new editor.HttpError(400, 'text: a string');
    const at = editor.inside(path, String(file));
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, text);
    editor.emit(path, { note: text });
    return { ok: true };
  },
  'GET /answers-itself': ({ res }) => { res.writeHead(204); res.end(); },
});
`);
/* one whose server code does not load */
mkdirSync(join(scratch, 'plugins', 'broken'));
writeFileSync(join(scratch, 'plugins', 'broken', 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'broken', extensions: { 'dev.bobbyfilm': { title: { en: 'Broken' }, on: true } } }));
writeFileSync(join(scratch, 'plugins', 'broken', 'server.mjs'), 'export default () => { throw new Error("not today"); };');
/* and one on, with no server code */
mkdirSync(join(scratch, 'plugins', 'plain'));
writeFileSync(join(scratch, 'plugins', 'plain', 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'plain', extensions: { 'dev.bobbyfilm': { title: { en: 'Plain' }, on: true } } }));

const { startEditor } = await import('./server.mjs');

/** @type {Awaited<ReturnType<typeof startEditor>>} */
let editor;
before(async () => { editor = await startEditor({ port: 0, openBrowser: () => {} }); });
after(async () => { await editor.close(); rmSync(scratch, { recursive: true, force: true }); });

const api = (/** @type {string} */ path, { method = 'GET', body, key = editor.key, headers = {} } = /** @type {{ method?: string, body?: unknown, key?: string | null, headers?: Record<string, string> }} */ ({})) => fetch(`${editor.origin}${path}`, {
  method,
  headers: { ...(key ? { 'x-editor-key': key } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body ? JSON.stringify(body) : undefined,
  redirect: 'manual',
});

/** A project's stream of events (a WebSocket), until `until(events)`. */
function collect(/** @type {string} */ path, /** @type {(events: any[]) => boolean} */ until) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(`${editor.origin.replace(/^http/, 'ws')}${path}`, { headers: { 'x-editor-key': editor.key } });
    /** @type {any[]} */
    const events = [];
    ws.onmessage = (e) => { events.push(JSON.parse(String(e.data))); if (until(events)) ws.close(); };
    ws.onclose = () => done(events);
    ws.onerror = () => fail(new Error(`${path}: the stream did not open`));
  });
}

test('an own plugin\'s routes: the key needed, a project\'s file read and written, its pages told, gone while it is off', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { name: 'Notes' } })).json();
  const note = `/api/plugins/example-api/projects/${encodeURIComponent(project.id)}/note`;

  /* the key, as for every route of the API: none is 401; the cookie from another origin cannot write */
  assert.equal((await api(note, { key: null })).status, 401);
  assert.equal((await api(note, { method: 'POST', key: null, body: { text: 'x' } })).status, 401);
  const signIn = (await api(`/open?key=${editor.key}`, { key: null })).headers.getSetCookie()[0].split(';')[0];
  assert.equal((await api(note, { key: null, headers: { cookie: signIn } })).status, 200);
  assert.equal((await api(note, { method: 'POST', key: null, body: { text: 'x' }, headers: { cookie: signIn, origin: 'http://elsewhere.test' } })).status, 403);

  assert.deepEqual(await (await api(note)).json(), { text: '', plugin: 'example-api' });
  const told = collect(`/api/projects/${encodeURIComponent(project.id)}/events`, (events) => events.some((e) => e.type === 'plugin'));
  await new Promise((done) => setTimeout(done, 200));
  const wrote = await api(note, { method: 'POST', body: { text: 'hello' } });
  assert.equal(wrote.status, 200);
  assert.deepEqual(await wrote.json(), { ok: true });
  assert.equal(readFileSync(join(project.path, 'notes', 'example.txt'), 'utf8'), 'hello');
  assert.deepEqual(await (await api(note)).json(), { text: 'hello', plugin: 'example-api' });
  assert.deepEqual((await told).find((e) => e.type === 'plugin'), { type: 'plugin', plugin: 'example-api', data: { note: 'hello' } });

  /* a file outside the project, or in its .bobbyfilm/, is refused; an HttpError is answered with its status */
  assert.equal((await api(note, { method: 'POST', body: { text: 'x', file: '../outside.txt' } })).status, 400);
  assert.equal(existsSync(join(project.path, '..', 'outside.txt')), false);
  assert.equal((await api(note, { method: 'POST', body: { text: 'x', file: '.bobbyfilm/x.txt' } })).status, 400);
  assert.equal((await api(note, { method: 'POST', body: { text: 1 } })).status, 400);
  /* a handler may answer itself; a route not there, a project not there, are 404 */
  assert.equal((await api('/api/plugins/example-api/answers-itself')).status, 204);
  assert.equal((await api('/api/plugins/example-api/projects/nope/note')).status, 404);
  assert.equal((await api(`/api/plugins/example-api/projects/${encodeURIComponent(project.id)}/other`)).status, 404);
  assert.equal((await api(note, { method: 'DELETE' })).status, 404);
  /* a plugin with no server code, and one there is not, have no routes */
  assert.equal((await api('/api/plugins/plain/anything')).status, 404);
  assert.equal((await api('/api/plugins/nope/anything')).status, 404);
  /* one whose server code throws as it is loaded says so, with a 500 */
  const broken = await api('/api/plugins/broken/anything');
  assert.equal(broken.status, 500);
  assert.match((await broken.json()).error, /broken plugin's server code did not load: not today/);

  /* turned off: its routes are not there, at once; on again, they answer, with no restart */
  assert.equal((await api('/api/plugins/example-api', { method: 'PUT', body: { on: false } })).status, 200);
  assert.equal((await api(note)).status, 404);
  assert.equal((await api(note, { method: 'POST', body: { text: 'off' } })).status, 404);
  assert.equal(readFileSync(join(project.path, 'notes', 'example.txt'), 'utf8'), 'hello');
  assert.equal((await api('/api/plugins/example-api', { method: 'PUT', body: { on: true } })).status, 200);
  assert.deepEqual(await (await api(note)).json(), { text: 'hello', plugin: 'example-api' });
  assert.equal((await api(note, { method: 'POST', body: { text: 'again' } })).status, 200);
  assert.equal(readFileSync(join(project.path, 'notes', 'example.txt'), 'utf8'), 'again');
  /* removed (on: null): one BobbyFilm comes with is only turned off, so it is refused; anything else is not an answer */
  const removed = await api('/api/plugins/example-api', { method: 'PUT', body: { on: null } });
  assert.equal(removed.status, 409);
  assert.match((await removed.json()).error, /comes with BobbyFilm/);
  assert.equal((await api('/api/plugins/example-api', { method: 'PUT', body: { on: 'yes' } })).status, 400);
});
