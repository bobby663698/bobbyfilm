import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { watchEditorTools } from './editor-tools.mjs';

function child(code) {
  const proc = Object.assign(new EventEmitter(), { kills: 0, kill() { this.kills++; } });
  if (code != null) queueMicrotask(() => proc.emit('exit', code));
  return proc;
}

function fixture(t, overrides = {}) {
  const sent = [], finishes = [], probes = [];
  const tools = watchEditorTools({
    port: 39180, delay: 60_000,
    send: (message) => sent.push(message),
    begin: () => (error) => finishes.push(error),
    spawn: (file, args, opts) => {
      probes.push([file, args, opts.windowsHide]);
      return child(0);
    },
    launch: async () => ({ close: async () => {} }),
    install: () => { throw new Error('unexpected download'); },
    ...overrides,
  });
  t.after(() => tools.stop());
  const post = (url, port = 39180, method = 'POST') => channel('http.server.request.start')
    .publish({ request: { method, url, socket: { localPort: port } } });
  return { sent, finishes, probes, tools, post };
}

test('Editor remains idle on the home page, one early export and retry share a single check', async (t) => {
  const probe = Promise.withResolvers(), cleanup = Promise.withResolvers();
  let launches = 0;
  const { sent, finishes, probes, tools, post } = fixture(t, { launch: () => { launches++; return probe.promise; } });
  const url = '/api/plugins/film/projects/film1/exports';
  post(url, 39000);
  post(url, 39180, 'GET');
  post('/api/projects');
  await setImmediate();
  assert.equal(launches, 0);
  assert.deepEqual(probes, []);
  post(url + '?source=desktop');
  post('/api/plugins/film/batches/b/tasks/t/retry');
  await setImmediate();
  assert.equal(launches, 1);
  assert.deepEqual(probes, [['ffmpeg', ['-version'], true], ['ffprobe', ['-version'], true]]);
  assert.deepEqual(finishes, []);
  probe.resolve({ close: () => cleanup.promise });
  await setImmediate();
  assert.deepEqual(finishes, [null]);
  assert.deepEqual(sent, [{ type: 'ffmpeg', found: true }, { type: 'browser', state: 'ready' }]);
  cleanup.resolve();
  await tools.start();
  assert.equal(launches, 1);
});

test('idle timer runs real checks, a nonzero exit or spawn error means unavailable', async (t) => {
  for (const result of [3, 'missing']) {
    const reported = Promise.withResolvers();
    const { tools } = fixture(t, {
      delay: 1,
      spawn: (file) => {
        if (file === 'ffmpeg') return child(0);
        if (result !== 'missing') return child(result);
        const p = child();
        queueMicrotask(() => p.emit('error', new Error('missing')));
        return p;
      },
      send: (msg) => { if (msg.type === 'ffmpeg') reported.resolve(msg.found); },
    });
    const wait = setTimeout(() => reported.reject(new Error('timer missing')), 1500);
    try { assert.equal(await reported.promise, false); }
    finally { clearTimeout(wait); await tools.stop(); }
  }
});

test('missing Chromium installs once and re-probes before releasing batch exports', async (t) => {
  const installer = child();
  let launches = 0, installs = 0;
  const { sent, finishes, tools, post } = fixture(t, {
    launch: async () => {
      if (!launches++) throw new Error("Executable doesn't exist");
      return { close: async () => {} };
    },
    install: () => { installs++; return installer; },
  });
  post('/api/plugins/film/batches');
  await setImmediate();
  assert.equal(installs, 1);
  assert.deepEqual(finishes, []);
  installer.emit('exit', 0);
  await tools.start();
  assert.equal(launches, 2);
  assert.deepEqual(finishes, [null]);
  assert.deepEqual(sent.map((m) => m.state).filter(Boolean), ['downloading', 'ready']);
});

test('a failed install never reports ready, an unrelated probe error permits the export to try', async (t) => {
  for (const missing of [true, false]) {
    const { sent, finishes, tools } = fixture(t, {
      launch: async () => { throw new Error(missing ? "Executable doesn't exist" : 'GPU unavailable'); },
      install: () => child(2),
    });
    await tools.start();
    assert.equal(sent.filter((m) => m.state === 'failed').length, 1);
    assert.ok(!sent.some((m) => m.state === 'ready'));
    assert.deepEqual(finishes, [missing ? 'the download stopped (2)' : null]);
  }
});

test('a stuck media tool times out, quit cancels active children and suppresses late messages', async (t) => {
  const stuck = child(), installer = child();
  const { tools, sent, finishes } = fixture(t, {
    timeout: 10, spawn: (file) => file === 'ffmpeg' ? stuck : child(0),
    launch: async () => { throw new Error("Executable doesn't exist"); },
    install: () => installer,
  });
  const done = tools.start();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(stuck.kills, 1);
  assert.ok(sent.some((m) => m.found === false));
  await tools.stop();
  installer.emit('exit', 0);
  await done;
  assert.equal(installer.kills, 1);
  assert.deepEqual(finishes, ['BobbyFilm is closing']);
  assert.deepEqual(sent.map((m) => m.state).filter(Boolean), ['downloading']);
});

test('quit before the timer prevents launches and a late probe closes only its own browser', async (t) => {
  const first = fixture(t);
  await first.tools.stop();
  first.post('/api/plugins/film/batches');
  await first.tools.start();
  assert.deepEqual(first.probes, []);
  const probe = Promise.withResolvers();
  const { tools, sent } = fixture(t, { launch: () => probe.promise });
  const done = tools.start();
  const stopping = tools.stop();
  let closed = 0;
  probe.resolve({ close: async () => { closed++; } });
  await Promise.all([done, stopping]);
  assert.equal(closed, 1);
  assert.deepEqual(sent, []);
});
