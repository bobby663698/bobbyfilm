import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { waitForHeadlessInstallation } from 'bobbyfilm/browser';

test('an export at Editor ready waits for the first browser probe, but not its cleanup', { timeout: 10000 }, async (t) => {
  const entry = new URL('./editor-process.mjs', import.meta.url).href;
  const launch = Promise.withResolvers();
  const cleanup = Promise.withResolvers();
  const probing = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const parent = new EventEmitter();
  let launches = 0;
  parent.launch = () => {
    launches++;
    probing.resolve();
    return launch.promise;
  };
  const browser = JSON.stringify(import.meta.resolve('bobbyfilm/browser'));
  const stubs = new Map([
    ['bobbyfilm/server', 'export const startEditor = async () => { process.parentPort.recover(); return {}; }, vaultSealer = () => {};'],
    ['bobbyfilm/browser', `export { beginHeadlessInstallation, onHeadlessDemand } from ${browser}; export const launch = process.parentPort.launch;`],
  ]);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === entry && stubs.has(name)) {
        return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(name)), shortCircuit: true };
      }
      return next(name, context);
    },
  });
  const original = process.parentPort;
  const monitors = new Set(process.listeners('uncaughtExceptionMonitor'));
  process.parentPort = parent;
  t.after(() => {
    hooks.deregister();
    if (original === undefined) delete process.parentPort;
    else process.parentPort = original;
    for (const listener of process.listeners('uncaughtExceptionMonitor')) {
      if (!monitors.has(listener)) process.off('uncaughtExceptionMonitor', listener);
    }
  });

  const cancel = new AbortController();
  const results = [];
  let recoveredBeforeReady = false;
  parent.recover = () => {
    void waitForHeadlessInstallation(new AbortController().signal).then(() => results.push('recovered'));
    recoveredBeforeReady = launches === 1;
  };
  parent.postMessage = ({ type }) => {
    if (type === 'secrets:read') parent.emit('message', { data: { type: 'secrets' } });
    if (type === 'ready') {
      void waitForHeadlessInstallation(new AbortController().signal).then(() => results.push('ready'));
      void waitForHeadlessInstallation(cancel.signal).then(() => results.push('second'), e => results.push(e.name));
    }
  };
  const utility = import(entry);
  await Promise.race([probing.promise, utility]);
  cancel.abort();
  await setImmediate();
  const duringProbe = [...results];
  launch.resolve({ close() { closing.resolve(); return cleanup.promise; } });
  await Promise.race([closing.promise, utility]);
  await setImmediate();
  const duringCleanup = [...results];
  cleanup.resolve();
  await utility;
  /* Only the cancelled job can finish while the launch is pending. Cleanup must not block its peer. */
  assert.equal(recoveredBeforeReady, true);
  assert.equal(launches, 1);
  assert.deepEqual(duringProbe, ['AbortError']);
  assert.deepEqual(duringCleanup, ['AbortError', 'recovered', 'ready']);
});
