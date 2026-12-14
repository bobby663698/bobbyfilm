// A plugin someone made with an element and a program: what the element asks of /api/plugins/<uid>/… reaches its
// program for the project it names, as an own plugin's server.mjs answers its routes, and what the program posts to
// BOBBYFILM_EVENTS with its run's token is taken; nothing else is.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'bf-program-route-')));
process.env.BOBBYFILM_HOME = join(scratch, 'home');
process.env.BOBBYFILM_SHARED_HOME = join(scratch, 'shared');
process.env.BOBBYFILM_LIBRARY = join(scratch, 'library');
process.env.BOBBYFILM_SKILLS = join(scratch, 'Skills');
process.env.BOBBYFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

/* the person's plugin: a manifest, an element, and a program that answers and tells its pages */
const folder = join(process.env.BOBBYFILM_SKILLS, 'grade');
mkdirSync(join(folder, 'skills', 'grade'), { recursive: true });
writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
  $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'grade', version: '1.0.0',
  extensions: { 'dev.bobbyfilm': { title: { en: 'Grade' }, summary: { en: 'Grades the picture.' } } },
}));
writeFileSync(join(folder, 'skills', 'grade', 'SKILL.md'), '---\nname: grade\ndescription: Grade a film.\n---\n');
writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'grade', browser: 'ui.js', scripts: { start: 'node server.mjs' } }));
writeFileSync(join(folder, 'ui.js'), 'export default class extends HTMLElement {}\n');
writeFileSync(join(folder, 'server.mjs'), `import { createServer } from 'node:http';
createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  if (req.url.startsWith('/tell')) {
    const told = await fetch(process.env.BOBBYFILM_EVENTS, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bobbyfilm-token': process.env.BOBBYFILM_EVENTS_TOKEN }, body: JSON.stringify({ graded: true }) });
    return res.end(JSON.stringify({ told: told.status }));
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null, project: process.env.BOBBYFILM_PROJECT }));
}).listen(Number(process.env.PORT), process.env.HOST);
`);
/* a project, and the person's leave for the plugin to run */
const film = join(process.env.BOBBYFILM_LIBRARY, 'Film');
mkdirSync(film, { recursive: true });
writeFileSync(join(film, 'bobbyfilm.html'), '<!doctype html><html><head></head><body></body></html>\n');
const { setPluginRuns, setSkillOn } = await import('../../../packages/bobbyfilm/src/skills.mjs');
setPluginRuns({ uid: 'local/grade', source: 'mine' }, null, true);
const { startEditor } = await import('../../../packages/bobbyfilm/editor/server/server.mjs');

test('an element\'s routes are its program\'s, for the project it names; its program\'s events are taken by its token alone', { skip: process.platform === 'win32', timeout: 60_000 }, async (t) => {
  const editor = await startEditor({ port: 0, openBrowser: () => {} });
  t.after(() => editor.close());
  const origin = editor.origin;
  const call = (path, { method = 'GET', project, body } = {}) => fetch(`${origin}/api/${path}`, {
    method, headers: { 'x-editor-key': editor.key, ...(project ? { 'x-bobbyfilm-project': project } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const { projects } = await (await call('projects')).json();
  const project = projects.find((p) => p.path === film);
  assert.ok(project, 'the project is listed');
  /* with no project named, which program would answer is not known */
  assert.equal((await call('plugins/local%2Fgrade/notes/1')).status, 400);
  /* named: its program answers, started for that project */
  const got = await call('plugins/local%2Fgrade/notes/1?full=1', { project: project.id });
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), { method: 'GET', url: '/notes/1?full=1', body: null, project: film });
  const posted = await (await call('plugins/local%2Fgrade/notes', { method: 'POST', project: project.id, body: { text: 'warm' } })).json();
  assert.deepEqual([posted.method, posted.body], ['POST', { text: 'warm' }]);
  /* what it tells its pages: taken with its token, refused without */
  assert.deepEqual(await (await call('plugins/local%2Fgrade/tell', { project: project.id })).json(), { told: 200 });
  assert.equal((await fetch(`${origin}/api/plugin-events`, { method: 'POST', headers: { 'x-bobbyfilm-token': '0'.repeat(48), 'content-type': 'application/json' }, body: '{}' })).status, 403);
  /* turned off, its routes are not there */
  setSkillOn('local/grade', false);
  assert.equal((await call('plugins/local%2Fgrade/notes/1', { project: project.id })).status, 404);
});
