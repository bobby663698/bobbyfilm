import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const PROXY = resolve(here, 'community-proxy.mjs');

/** A port nothing listens on: the upstream that is not there. */
const deadPort = async () => {
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
};

/** Starts the proxy with an upstream and a data folder; returns its address and how to stop it. */
const startProxy = async (upstream, data) => {
  const port = await deadPort();
  const child = spawn(process.execPath, [PROXY, '--port', String(port), '--upstream', upstream, '--data', data],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const address = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${address}/health`);
      if (r.ok) return { address, stop: () => child.kill(), port };
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error('the proxy did not start');
};

const get = async (address, path) => {
  const r = await fetch(address + path);
  return { status: r.status, text: await r.text() };
};

test('a public read is answered by the upstream and kept for when it is not there', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  /* an upstream that answers one path and is then stopped */
  const upstream = createServer((req, res) => {
    if (req.url === '/v1/community/index') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: 1, skills: [{ id: 'a' }], examples: [] }));
      return;
    }
    if (req.url === '/v1/community/skills') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ skills: [{ id: 's1' }], count: 1 }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;

  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data);
  try {
    /* the index is answered by the upstream */
    const index = await get(address, '/v1/community/index');
    assert.equal(index.status, 200);
    assert.deepEqual(JSON.parse(index.text).skills, [{ id: 'a' }]);

    /* another public read is answered too, and kept */
    const skills = await get(address, '/v1/community/skills');
    assert.equal(skills.status, 200);
    assert.deepEqual(JSON.parse(skills.text).skills, [{ id: 's1' }]);

    /* the upstream is gone */
    await new Promise((r) => upstream.close(r));

    /* the index is answered from what was kept */
    const again = await get(address, '/v1/community/index');
    assert.equal(again.status, 200);
    assert.deepEqual(JSON.parse(again.text).skills, [{ id: 'a' }], 'the index comes from the copy kept');

    /* and so is the other read: it was kept as well */
    const kept = await get(address, '/v1/community/skills');
    assert.equal(kept.status, 200);
    assert.deepEqual(JSON.parse(kept.text).skills, [{ id: 's1' }], 'the skills come from the copy kept');
  } finally {
    stop();
  }
});

test('one path\'s kept answer is not given for another', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  const upstream = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/community/skills') res.end(JSON.stringify({ skills: [{ id: 's1' }] }));
    else if (req.url === '/v1/community/examples') res.end(JSON.stringify({ examples: [{ id: 'e1' }] }));
    else res.end(JSON.stringify({ nothing: true }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;

  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data);
  try {
    await get(address, '/v1/community/skills');
    await get(address, '/v1/community/examples');
    await new Promise((r) => upstream.close(r));

    const skills = await get(address, '/v1/community/skills');
    assert.deepEqual(JSON.parse(skills.text).skills, [{ id: 's1' }]);
    const examples = await get(address, '/v1/community/examples');
    assert.deepEqual(JSON.parse(examples.text).examples, [{ id: 'e1' }], 'each path has its own answer');
  } finally {
    stop();
  }
});

test('a path that was never answered falls back to an empty answer, not an error', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  const port = await deadPort();
  const { address, stop } = await startProxy(`http://127.0.0.1:${port}`, data);
  try {
    const r = await get(address, '/v1/community/search?q=zzz');
    assert.equal(r.status, 200, 'the editor is not put into an error state');
    assert.doesNotThrow(() => JSON.parse(r.text));
  } finally {
    stop();
  }
});
