import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { startEditor } from './server.mjs';
import { hostedAddress } from './fetch-hosted.mjs';

/* the routes of "Open folder…", "Get from GitHub…", the examples and "Locate…" (the work itself: browse, fetch-repo,
   examples and projects tests) */
let editor, scratch;
before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'bf-sources-'));
  process.env.BOBBYFILM_HOME = join(scratch, 'home');
  process.env.BOBBYFILM_LIBRARY = join(scratch, 'library');
  process.env.BOBBYFILM_EXAMPLES_INDEX = join(scratch, 'examples.json');
  writeFileSync(process.env.BOBBYFILM_EXAMPLES_INDEX, JSON.stringify({ examples: [{ name: 'one-prompt', owner: 'bobbyfilm', via: 'bobbyfilm', title: 'One Prompt', duration: '1:29', hosted: { manifest: 'b'.repeat(64) } }] }));
  editor = await startEditor({ port: 0, openBrowser: () => {} });
});
after(() => { delete process.env.BOBBYFILM_EXAMPLES_INDEX; return editor.close(); });

const api = async (path, { method = 'GET', body } = {}) => {
  const res = await fetch(`${editor.origin}/api/${path}`, {
    method,
    headers: { 'x-editor-key': editor.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};

test('a folder is opened only when it is a project (create false); one that is not is said with its code', async () => {
  const plain = join(scratch, 'plain');
  mkdirSync(plain);
  const asked = await api('projects', { method: 'POST', body: { path: plain, create: false } });
  assert.deepEqual([asked.status, asked.body.code], [409, 'not-project']);
  /* the person said yes: it is made a project (src/project-folder.mjs), no film written */
  const started = await api('projects', { method: 'POST', body: { path: plain } });
  assert.equal(started.status, 200);
  assert.equal(started.body.project.name, 'plain');
});

test('the folder browser shows the home folder only', async () => {
  const home = await api('browse');
  assert.equal(home.status, 200);
  assert.ok(Array.isArray(home.body.folders) && home.body.places[0].id === 'home');
  if (homedir() !== '/') assert.equal((await api(`browse?path=${encodeURIComponent('/')}`)).body.code, 'outside');
});

test('a fetch: a wrong address is refused at once, with its code; an unknown job is a 404', async () => {
  const wrong = await api('projects/fetch', { method: 'POST', body: { url: 'https://example.com/o/r' } });
  assert.deepEqual([wrong.status, wrong.body.code], [400, 'host']);
  assert.equal((await api('projects/fetch', { method: 'POST', body: {} })).body.code, 'url');
  assert.equal((await api('projects/fetch/nope')).status, 404);
});

test('the examples, from the index Editor is pointed at', async () => {
  const { body } = await api('examples');
  assert.deepEqual(body.examples.map((e) => [e.id, e.duration, e.url]), [['bobbyfilm.one-prompt', 89, hostedAddress('bobbyfilm', 'one-prompt', 'b'.repeat(64))]]);
});

test('a public preview-only film cannot be copied by job URL or by a cached folder request', async () => {
  const manifest = 'c'.repeat(64);
  const film = { name: 'preview', owner: 'mira', via: 'openfilm', title: 'Preview', hosted: { manifest, remixable: false },
    playback: { master: 'https://example.test/film.m3u8', preview: 'https://example.test/demo.mp4' } };
  writeFileSync(process.env.BOBBYFILM_EXAMPLES_INDEX, JSON.stringify({ examples: [film] }));
  const { forgetIndex } = await import('./examples.mjs');
  forgetIndex();
  const [preview] = (await api('examples')).body.examples;
  assert.equal(preview.video, film.playback.preview);
  for (const digest of ['', manifest]) {
    const url = hostedAddress(film.owner, film.name, digest);
    const reply = await api('projects/fetch', { method: 'POST', body: { url } });
    assert.equal(reply.status, 403);
  }
  assert.equal((await api('examples/mira.preview/folder', { method: 'POST' })).status, 403);
});

test('a project whose folder moved is located, though its folder is gone; it opens again', async () => {
  const { body: { project } } = await api('projects', { method: 'POST', body: { path: join(scratch, 'was-here') } });
  renameSync(project.path, join(scratch, 'is-here'));
  assert.equal((await api(`projects/${project.id}`)).status, 410);
  assert.equal((await api(`projects/${project.id}/locate`, { method: 'POST', body: { path: 'relative' } })).status, 400);
  const located = await api(`projects/${project.id}/locate`, { method: 'POST', body: { path: join(scratch, 'is-here') } });
  assert.equal(located.status, 200);
  assert.equal(located.body.project.id, project.id);
  assert.equal((await api(`projects/${project.id}`)).status, 200);
});

test('the editor keeps previews but rejects both copy routes from stale or disk-only OpenFilm listings', async t => {
  const { forgetIndex } = await import('./examples.mjs');
  const local = process.env.BOBBYFILM_EXAMPLES_INDEX;
  const before = process.env.BOBBYFILM_COMMUNITY_URL;
  const film = { name: 'scene', owner: 'mira', via: 'openfilm', title: 'Scene', hosted: { manifest: 'a'.repeat(64), remixable: true },
    playback: { master: 'https://example.test/film.m3u8', preview: 'https://example.test/demo.mp4' } };
  const index = JSON.stringify({ version: 1, skills: [], examples: [film] });
  let stale = false;
  const service = createServer((req, res) => {
    if (stale) res.setHeader('x-bobbyfilm-edge', 'stale');
    res.setHeader('content-type', 'application/json');
    res.end(index);
  });
  t.after(() => {
    service.close();
    process.env.BOBBYFILM_EXAMPLES_INDEX = local;
    if (before === undefined) delete process.env.BOBBYFILM_COMMUNITY_URL;
    else process.env.BOBBYFILM_COMMUNITY_URL = before;
    forgetIndex();
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://127.0.0.1:' + service.address().port;
  process.env.BOBBYFILM_EXAMPLES_INDEX = 'bobbyfilm';
  forgetIndex();
  const check = async () => {
    const copy = await api('projects/fetch', { method: 'POST', body: { url: hostedAddress(film.owner, film.name) } });
    assert.equal(copy.status, 503);
    assert.equal(copy.body.code, 'network');
    assert.match(copy.body.error, /connection.*try again/i);
    const folder = await api('examples/mira.scene/folder', { method: 'POST' });
    assert.equal(folder.status, 503);
    assert.match(folder.body.error, /connection.*try again/i);
    assert.equal((await api('examples')).body.examples[0].video, film.playback.preview);
  };
  assert.equal((await api('examples')).body.examples[0].remixable, true);
  stale = true;
  await check();
  process.env.BOBBYFILM_EXAMPLES_INDEX = local;
  writeFileSync(local, index);
  forgetIndex();
  await check();
});
