import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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
const startProxy = async (upstream, data, extra = [], script = PROXY) => {
  const port = await deadPort();
  const child = spawn(process.execPath, [script, '--port', String(port), '--upstream', upstream, '--data', data, ...extra],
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
  return { status: r.status, text: await r.text(), etag: r.headers.get('etag'), stale: r.headers.get('x-bobbyfilm-edge') };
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

test('a source manifest is neither persisted nor reused after permission can no longer be checked', async t => {
  const data = mkdtempSync(join(tmpdir(), 'bf-proxy-'));
  let stale = false;
  const upstream = createServer((req, res) => {
    if (stale) res.setHeader('x-openfilm-edge', 'stale');
    res.end(JSON.stringify({ remixable: true, files: [{ url: 'https://example.invalid/file' }] }));
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const { address, stop } = await startProxy(`http://127.0.0.1:${upstream.address().port}`, data);
  t.after(() => { stop(); upstream.close(); });
  const path = '/v1/community/films/mira/sea?v=1';
  assert.equal((await get(address, path)).status, 200);
  assert.deepEqual(readdirSync(data), []);
  stale = true;
  assert.equal((await get(address, path)).status, 503);
  await new Promise(r => upstream.close(r));
  assert.equal((await get(address, path)).status, 503);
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

test('the offline service pages only its own saved films and posts and has a stable revision', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'bf-local-'));
  const examples = [{ owner: 'qa', name: 'first', at: '2024-08-02' }, { owner: 'qa', name: 'second', at: '2024-08-03' }];
  const tutorials = [{ kind: 'tutorial', owner: 'qa', name: 'guide' }];
  writeFileSync(join(data, 'community.json'), JSON.stringify({ examples, tutorials }));
  const local = await startProxy('', data, [], resolve(here, 'community-server.mjs'));
  t.after(() => local.stop());
  const page = async q => {
    const r = await get(local.address, '/v1/community/feed?' + q);
    assert.equal(r.status, 200);
    return JSON.parse(r.text);
  };
  assert.deepEqual(await page('kind=films&sort=new&limit=1'), {items:[examples[1]], next:'1', total:2});
  assert.deepEqual(await page('kind=films&sort=new&limit=1&cursor=1'), {items:[examples[0]], next:null, total:2});
  assert.deepEqual((await page('kind=films&ids=example:qa/second')).items, [examples[1]]);
  assert.deepEqual(await page('kind=films&owner=missing'), {items:[], next:null, total:0});
  assert.deepEqual(await page('kind=posts'), {items:tutorials, next:null, total:1});
  assert.equal((await get(local.address, '/v1/community/feed?kind=bad')).status, 400);
  const first = await get(local.address, '/v1/community/index');
  assert.ok(first.etag);
  assert.deepEqual(JSON.parse(first.text).tutorials, tutorials);
  await new Promise(r => setTimeout(r, 25));
  assert.equal((await get(local.address, '/v1/community/index')).text, first.text);
});

const isolatedProxy = async (t, handle) => {
  const upstream = createServer(handle);
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const server = await startProxy('http://127.0.0.1:' + upstream.address().port, mkdtempSync(join(tmpdir(), 'bf-proxy-')));
  t.after(() => server.stop());
  return server.address;
};

test('cold failure and bad or stale replies never report a fresh index and recovery replaces it', async (t) => {
  let status = 503, edge = '', response = '{}';
  const address = await isolatedProxy(t, (_, res) => {
    res.writeHead(status, { 'content-type': 'application/json', 'x-bobbyfilm-edge': edge });
    res.end(response);
  });
  const path = '/v1/community/index';
  assert.equal((await get(address, path)).stale, 'stale');
  const good = { version: 1, skills: [], examples: [{ name: 'cached' }] };
  status = 200;
  response = JSON.stringify(good);
  assert.equal((await get(address, path + '?v=test')).stale, null);
  for (const bad of ['{}', '<bad>', JSON.stringify({ ...good, examples: [] })]) {
    response = bad;
    if (bad.includes('version')) edge = 'stale';
    const old = await get(address, path);
    assert.equal(old.stale, 'stale');
    assert.deepEqual(JSON.parse(old.text), good);
  }
  status = 429;
  edge = '';
  assert.deepEqual(JSON.parse((await get(address, path)).text), good);
  status = 200;
  response = JSON.stringify({ ...good, examples: [] });
  const fresh = await get(address, path);
  assert.equal(fresh.stale, null);
  assert.deepEqual(JSON.parse(fresh.text).examples, []);
});

test('offline feeds keep the exact query and never replace it with an error object', async (t) => {
  const path = '/v1/community/feed?kind=films';
  const good = { items: [{ owner: 'qa', name: 'first' }], next: null, total: 1 };
  let status = 503, response = '{}';
  const address = await isolatedProxy(t, (_, res) => res.writeHead(status).end(response));
  assert.deepEqual(JSON.parse((await get(address, path)).text), {items:[], next:null, total:0});
  status = 200;
  response = JSON.stringify(good);
  assert.equal((await get(address, path)).stale, null);
  response = '{"error":"bad"}';
  assert.deepEqual(JSON.parse((await get(address, path)).text), good);
  status = 503;
  const offline = await get(address, path);
  assert.equal(offline.stale, 'stale');
  assert.deepEqual(JSON.parse(offline.text), good);
  assert.deepEqual(JSON.parse((await get(address, path + '&cursor=2')).text).items, []);
});

test('the anonymous read proxy never forwards or acknowledges publication writes', async t => {
  let seen = 0;
  const address = await isolatedProxy(t, (_, res) => { seen++; res.end('{}'); });
  for (const path of ['comments', 'submissions', 'social', 'index']) {
    const reply = await fetch(address + '/v1/community/' + path, { method: 'POST' });
    assert.equal(reply.status, 405);
  }
  assert.equal(seen, 0);
});

test('an existing login does not make the public proxy writable or forward credentials', async t => {
  let calls = 0;
  const address = await isolatedProxy(t, (_, res) => { calls++; res.end('{}'); });
  const reply = await fetch(address + '/v1/community/submissions', { method: 'POST', headers: { cookie: 'mock=1' } });
  assert.equal(reply.status, 405);
  assert.equal(calls, 0);
});

test('directory revalidation passes the ETag, honors stale and throttle signals and never passes credentials', async t => {
  let mode = 'fresh';
  const requests = [];
  const address = await isolatedProxy(t, (req, res) => {
    requests.push(req.headers);
    if (mode === 'throttle') return res.writeHead(429, { 'retry-after': '17' }).end();
    if (mode === 'unchanged') return res.writeHead(304, { etag: '"one"' }).end();
    res.writeHead(200, { etag: '"one"', 'x-openfilm-edge': mode });
    res.end(JSON.stringify({ version: 1, skills: [], examples: [{ name: mode }] }));
  });
  const url = address + '/v1/community/index';
  const headers = { 'if-none-match': '"one"', 'cache-control': 'no-cache', cookie: 'private=1' };
  assert.equal((await fetch(url)).status, 200);
  mode = 'unchanged';
  assert.equal((await fetch(url, { headers })).status, 304);
  assert.equal(requests[1]['if-none-match'], '"one"');
  assert.equal(requests[1].cookie, undefined);
  mode = 'stale';
  const stale = await fetch(url, { headers });
  assert.equal(stale.headers.get('x-bobbyfilm-edge'), 'stale');
  assert.equal((await stale.json()).examples[0].name, 'fresh');
  mode = 'throttle';
  const limited = await fetch(url);
  assert.equal(limited.headers.get('retry-after'), '17');
  assert.equal(limited.headers.get('x-bobbyfilm-edge'), 'stale');
});

test('public events flow before the upstream closes, and poster bytes survive unchanged', { timeout: 12_000 }, async t => {
  const bytes = Buffer.from([255, 216, 0, 255, 217]);
  const address = await isolatedProxy(t, (req, res) => {
    if (req.url.endsWith('/poster')) return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(bytes);
    assert.equal(req.headers.accept, 'text/event-stream');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('event: hello\ndata: {"index":"one"}\n\n');
  });
  const poster = await fetch(address + '/v1/community/films/user/film/poster');
  assert.deepEqual(Buffer.from(await poster.arrayBuffer()), bytes);
  const stream = await fetch(address + '/v1/community/events', { signal: AbortSignal.timeout(3000) });
  const reader = stream.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: hello/);
  await reader.cancel();
});

test('refresh gets a genuine upstream version or a reproducible content tag, never a cache timestamp', async t => {
  const path = '/v1/community/index';
  let tag = 'W/"directory-1"';
  const examples = [];
  const address = await isolatedProxy(t, (_, res) => {
    if (tag) res.setHeader('etag', tag);
    res.end(JSON.stringify({version:1, skills:[], examples}));
  });
  assert.equal((await get(address, path)).etag, tag);
  tag = null;
  const generated = (await get(address, path)).etag;
  assert.ok(generated);
  assert.equal((await get(address, path)).etag, generated);
  examples.push({ name: 'demo' });
  assert.notEqual((await get(address, path)).etag, generated);
});
