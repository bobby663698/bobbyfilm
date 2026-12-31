import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { onHeadlessDemand, beginHeadlessInstallation, waitForHeadlessInstallation } from 'bobbyfilm/browser';
import { watchEditorTools } from './editor-tools.mjs';

function child(code) {
  const proc = Object.assign(new EventEmitter(), { kills: 0, kill() { this.kills++; } });
  if (code != null) queueMicrotask(() => proc.emit('exit', code));
  return proc;
}

function fixture(t, overrides = {}) {
  const sent = [], finishes = [], probes = [];
  let wake;
  const tools = watchEditorTools({
    onDemand: (fn) => { wake = fn; return () => { wake = undefined; }; }, delay: 60_000,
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
  tools.arm();
  return { sent, finishes, probes, tools, demand: () => wake?.() };
}

test('Editor remains idle on the home page, one early export and retry share a single check', async (t) => {
  const probe = Promise.withResolvers(), cleanup = Promise.withResolvers();
  let launches = 0;
  const { sent, finishes, probes, tools, demand } = fixture(t, { launch: () => { launches++; return probe.promise; } });
  await setImmediate();
  assert.equal(launches, 0);
  assert.deepEqual(probes, []);
  demand();
  demand();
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
  const { sent, finishes, tools, demand } = fixture(t, {
    launch: async () => {
      if (!launches++) throw new Error("Executable doesn't exist");
      return { close: async () => {} };
    },
    install: () => { installs++; return installer; },
  });
  demand();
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
  first.demand();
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

test('the next export retries a failed browser install, never loops or re-runs the media probes', async (t) => {
  let downloads = 0, launches = 0;
  const { sent, tools, probes } = fixture(t, {
    onDemand: onHeadlessDemand, begin: beginHeadlessInstallation,
    launch: async () => {
      launches++;
      if (downloads < 2) throw new Error("Executable doesn't exist");
      return { close: async () => {} };
    },
    install: () => child(++downloads === 1 ? 7 : 0),
  });
  await assert.rejects(waitForHeadlessInstallation(AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(launches, 0);
  const wait = () => waitForHeadlessInstallation(new AbortController().signal);
  await assert.rejects(wait(), /download stopped \(7\)/);
  await setImmediate();
  assert.equal(downloads, 1);
  await Promise.all([wait(), wait()]);
  await tools.start();
  assert.equal(downloads, 2);
  assert.equal(launches, 3);
  assert.equal(probes.length, 2);
  assert.deepEqual(sent.map((m) => m.state).filter(Boolean), ['downloading', 'failed', 'downloading', 'ready']);
});

test('quitting during a probe rejects queued exports and removes the demand listener', async (t) => {
  const pending = Promise.withResolvers();
  const { tools } = fixture(t, {
    onDemand: onHeadlessDemand, begin: beginHeadlessInstallation, launch: () => pending.promise,
  });
  const job = waitForHeadlessInstallation(new AbortController().signal);
  const stopping = tools.stop();
  await assert.rejects(job, /BobbyFilm is closing/);
  pending.resolve({ close: async () => {} });
  await stopping;
  // CLI and later callers without a desktop listener must not block.
  await waitForHeadlessInstallation(new AbortController().signal);
});
