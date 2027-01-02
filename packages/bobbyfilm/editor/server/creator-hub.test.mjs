import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creatorMedia, creatorStore, editorRequest, serveCreators } from './creator-hub.mjs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { personsSay } from './server.mjs';
import { createServer } from 'node:http';

const tmp = () => mkdtempSync(join(tmpdir(), 'bf-creators-'));
const card = {
  op: 'submit',
  title: 'A sequence',
  kind: 'workflow',
  description: 'Edit first',
  reuse: true,
  workflow: {
    name: 'Demo',
    version: 1,
    nodes: [
      { id: 'i', kind: 'input', x: 0, y: 0 },
      { id: 'v', kind: 'video', x: 280, y: 0, text: 'a walk' },
    ],
    edges: [{ from: 'i', to: 'v', order: 0 }],
  },
};

test('moderated submissions are private until approved, then reusable across independent creators', () => {
  const dir = tmp();
  const act = creatorStore(dir);
  const alice = act('a', { op: 'profile', name: 'Alice' }).me;
  act('b', { op: 'profile', name: 'Bob' });
  const [post] = act('a', card).posts;
  assert.equal(post.state, 'pending');
  assert.deepEqual(act('b').posts, []);
  assert.throws(() => act('b', { op: 'approve', id: post.id }));
  act('admin', { op: 'approve', id: post.id }, true);
  assert.equal(act('b').posts[0].workflow.nodes[1].text, 'a walk');
  act('b', { op: 'follow', id: alice.id, on: true });
  act('b', { op: 'like', id: post.id, on: true });
  act('b', { op: 'comment', id: post.id, text: 'Clear and useful' });
  const seen = creatorStore(dir)('a');
  assert.equal(seen.posts[0].likes, 1);
  assert.equal(seen.posts[0].comments[0].text, 'Clear and useful');
  assert.equal(seen.notifications.length, 4);
  assert.throws(() => act('b', { op: 'remove', id: post.id }));
  assert.equal(act('a', { op: 'remove', id: post.id }).posts.length, 0);
  assert.equal(act('b').posts.length, 0);
});

test('only another moderator can curate a published item for daily picks', () => {
  const act = creatorStore(tmp());
  act('a', { op: 'profile', name: 'Alice' });
  const [post] = act('a', { ...card, featured: true }).posts;
  const feature = { op: 'feature', id: post.id, on: true };
  assert.ok(!post.featured);
  assert.throws(() => act('admin', feature, true), { status: 403 });
  act('admin', { op: 'approve', id: post.id }, true);
  assert.throws(() => act('b', feature), { status: 403 });
  assert.throws(() => act('a', feature, true), { status: 403 });
  act('admin', feature, true);
  assert.equal(act('b').posts[0].featured, true);
  act('admin', { ...feature, on: false }, true);
  assert.equal(act('b').posts[0].featured, false);
});

test('private shelf persists, accepts only inert workflows and never stores unspecified fields', async () => {
  const home = tmp();
  const ask = (req) => editorRequest(req, {}, home);
  await ask({ op: 'profile', name: 'Local' });
  const dirty = structuredClone(card);
  dirty.workflow.nodes[0].path = 'private.mov';
  dirty.workflow.nodes[0].apiKey = 'should never appear';
  await ask(dirty);
  const saved = await ask({});
  assert.equal(saved.local, true);
  assert.equal(saved.posts[0].state, 'published');
  assert.deepEqual(saved.posts[0].workflow, card.workflow);
  await assert.rejects(ask({ ...card, reuse: false }));
  await assert.rejects(ask({ ...card, url: 'file:///C:/secret' }));
  await assert.rejects(
    ask({ ...card, workflow: { ...card.workflow, edges: [...card.workflow.edges, { from: 'v', to: 'i', order: 1 }] } })
  );
  assert.equal((await ask({})).posts.length, 1);
});

test('invited authors, readers and a moderator see different states over HTTP', async (t) => {
  const members = ['author', 'reader', 'admin'].map((id) => ({ id, key: randomUUID(), moderator: id === 'admin' }));
  const server = serveCreators(tmp(), members);
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const act = (index, req = {}) =>
    editorRequest(req, { BOBBYFILM_CREATORS_URL: base, BOBBYFILM_CREATOR_KEY: members[index]?.key ?? randomUUID() });
  await assert.rejects(act(8), { status: 401 });
  await act(0, { op: 'profile', name: 'Film maker' });
  await act(1, { op: 'profile', name: 'Reader' });
  await act(1, { op: 'follow', id: 'author', on: true });
  const {
    posts: [{ id }],
  } = await act(0, card);
  assert.equal((await act(1)).posts.length, 0);
  assert.equal((await act(2)).posts[0].state, 'pending');
  await assert.rejects(act(0, { op: 'approve', id }), { status: 403 });
  await act(2, { op: 'approve', id });
  const reader = await act(1);
  assert.equal(reader.posts[0].workflow.name, 'Demo');
  assert.equal(reader.notifications[0].type, 'new');
  assert.equal(reader.local, false);
  assert.equal((await act(1, { op: 'read' })).notifications[0].read, true);
});

test('creator controls are private to the editor user', () => {
  for (const route of ['creator-hub', 'creator-bookmarks', 'creator-media']) {
    assert.equal(personsSay([route], 'POST'), true);
    assert.equal(personsSay([route], 'GET'), true);
  }
});

test('the outgoing body contains only confirmed workflow fields', async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    res.end(JSON.stringify({ posts: [], following: [], notifications: [], me: null }));
  });
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const env = { BOBBYFILM_CREATORS_URL: 'http://127.0.0.1:' + server.address().port, BOBBYFILM_CREATOR_KEY: randomUUID() };
  const raw = structuredClone(card);
  raw.workflow.nodes[0].path = 'private.mov';
  raw.project = 'private folder';
  await editorRequest(raw, env);
  assert.deepEqual(requests[0].workflow, card.workflow);
  assert.equal('project' in requests[0], false);
  await editorRequest({ ...raw, kind: 'film', url: 'https://example.org/view', reuse: false }, env);
  assert.equal('workflow' in requests[1], false);
  await assert.rejects(editorRequest({ ...raw, kind: 'workflow', reuse: false }, env));
  assert.equal(requests.length, 2);
});

test('a single image attachment goes through the editor, stays private until reviewed and is unavailable after removal', async (t) => {
  const members = ['author', 'reader', 'admin'].map((id) => ({ id, key: randomUUID(), moderator: id === 'admin' }));
  const service = serveCreators(tmp(), members);
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  const access = (n) => ({
    BOBBYFILM_CREATORS_URL: 'http://127.0.0.1:' + service.address().port,
    BOBBYFILM_CREATOR_KEY: members[n].key,
  });
  const editor = createServer(async (req, res) => {
    try {
      await creatorMedia(req.url.slice(1) || undefined, req, res, access(Number(req.headers['test-member'])));
    } catch (e) {
      res.writeHead(e.status || 500).end();
    }
  });
  editor.listen(0, '127.0.0.1');
  await once(editor, 'listening');
  t.after(() => {
    editor.close();
    service.close();
  });
  const origin = 'http://127.0.0.1:' + editor.address().port + '/';
  await editorRequest({ op: 'profile', name: 'Editor' }, access(0));
  const submit = (bytes) => {
    const meta = Buffer.from(JSON.stringify({ op: 'submit', kind: 'asset', title: 'A still', path: 'private' }));
    const body = Buffer.concat([Buffer.from(String(meta.length).padStart(8, '0')), meta, bytes]);
    return fetch(origin, { method: 'POST', headers: { 'test-member': '0' }, body });
  };
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/hfcAAAAASUVORK5CYII=',
    'base64'
  );
  assert.equal((await submit(Buffer.from('<html>bad media</html>'))).status, 415);
  const sent = await submit(png);
  assert.equal(sent.status, 200);
  const { id } = await sent.json();
  const get = (n, range = '') => fetch(origin + id, { headers: { 'test-member': String(n), ...(range ? { range } : {}) } });
  assert.equal((await get(1)).status, 404);
  assert.equal((await get(2)).status, 200);
  await editorRequest({ op: 'approve', id }, access(2));
  assert.deepEqual(Buffer.from(await (await get(1)).arrayBuffer()), png);
  const part = await get(1, 'bytes=2-7');
  assert.equal(part.status, 206);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), png.subarray(2, 8));
  await editorRequest({ op: 'remove', id }, access(0));
  assert.equal((await get(1)).status, 404);
});
