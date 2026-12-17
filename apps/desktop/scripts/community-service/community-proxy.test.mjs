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
const startProxy = async (upstream, data, extra = []) => {
  const port = await deadPort();
  const child = spawn(process.execPath, [PROXY, '--port', String(port), '--upstream', upstream, '--data', data, ...extra],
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
  return { status: r.status, text: await r.text(), stale: r.headers.get('x-bobbyfilm-edge') };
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

test('an upstream that is briefly broken is tried again', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  let calls = 0;
  const upstream = createServer((req, res) => {
    calls += 1;
    if (calls === 1) { req.socket.destroy(); return; }  /* the first try breaks */
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ skills: [{ id: 'after-retry' }] }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;
  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data);
  try {
    const r = await get(address, '/v1/community/skills');
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.text).skills, [{ id: 'after-retry' }], 'the second try answered');
    assert.ok(calls >= 2, 'it was tried again');
  } finally {
    stop();
    await new Promise((r) => upstream.close(r));
  }
});

test('an upstream that answers with an error is tried again, and a throttled one is not', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  let calls = 0;
  const upstream = createServer((req, res) => {
    calls += 1;
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;
  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data);
  try {
    await get(address, '/v1/community/skills');
    assert.equal(calls, 2, 'a broken upstream is tried again once');
  } finally {
    stop();
    await new Promise((r) => upstream.close(r));
  }

  /* a throttled upstream is not tried again: it would only be throttled harder */
  const data2 = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  let throttled = 0;
  const upstream2 = createServer((req, res) => {
    throttled += 1;
    res.writeHead(429, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((r) => upstream2.listen(0, '127.0.0.1', r));
  const port2 = upstream2.address().port;
  const second = await startProxy(`http://127.0.0.1:${port2}`, data2);
  try {
    const r = await get(second.address, '/v1/community/skills');
    assert.equal(r.status, 200, 'the editor is not put into an error state');
    assert.equal(throttled, 1, 'a throttled upstream is not tried again');
  } finally {
    second.stop();
    await new Promise((r) => upstream2.close(r));
  }
});

test('an answer the editor cannot read is not kept', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  /* an upstream that answers with something that is not an index */
  const upstream = createServer((req, res) => {
    if (req.url === '/v1/community/index') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ version: 1 })); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ skills: [{ id: 's1' }] }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;
  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data);
  try {
    await get(address, '/v1/community/index');
    await new Promise((r) => upstream.close(r));
    /* the index that was not usable is not kept: the answer is the empty one, not a broken one */
    const again = await get(address, '/v1/community/index');
    const body = JSON.parse(again.text);
    assert.deepEqual(body.skills, [], 'the broken index was not kept');
  } finally {
    stop();
  }
});

test('a kept answer that has been kept a long while is said to be stale', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  const upstream = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ skills: [{ id: 's1' }] }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;
  /* every answer is stale straight away: what the editor reads is 'stale' or not */
  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data, ['--stale-after-ms', '0']);
  try {
    await get(address, '/v1/community/skills');
    await new Promise((r) => upstream.close(r));
    const again = await get(address, '/v1/community/skills');
    assert.equal(again.status, 200);
    assert.equal(again.stale, 'stale', 'the editor is told the answer is an old one');
  } finally {
    stop();
  }
});

test('many answers written at the same time all land', async () => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  const upstream = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ skills: [{ id: 's1' }] }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamPort = upstream.address().port;
  const { address, stop } = await startProxy(`http://127.0.0.1:${upstreamPort}`, data);
  try {
    /* the same path asked for many times at once: the writes do not take each other's file away */
    await Promise.all(Array.from({ length: 30 }, () => get(address, '/v1/community/skills')));
    await new Promise((r) => upstream.close(r));
    const again = await get(address, '/v1/community/skills');
    assert.equal(again.status, 200);
    assert.deepEqual(JSON.parse(again.text).skills, [{ id: 's1' }], 'the kept answer is whole');
  } finally {
    stop();
  }
});
