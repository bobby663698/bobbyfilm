import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';

test('utility import overlaps media probing, but the server only starts with the final media environment', async (t) => {
  const children = [];
  const fake = {
    fork() {
      const child = Object.assign(new EventEmitter(), {
        sent: [], killed: false,
        postMessage(value) { this.sent.push(value); },
        kill() { this.killed = true; },
      });
      children.push(child);
      return child;
    },
  };
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name !== 'electron') return next(name, context);
      return { url: 'data:text/javascript,export const utilityProcess = globalThis.fakeEditorUtility;', shortCircuit: true };
    },
  });
  globalThis.fakeEditorUtility = fake;
  t.after(() => { hooks.deregister(); delete globalThis.fakeEditorUtility; });
  const { startWindowEditor } = await import('./editor.mjs');
  const start = async (cancelled = () => false) => {
    const gate = Promise.withResolvers();
    const boot = startWindowEditor({
      getMedia: () => gate.promise, cancelled, home: import.meta.filename, port: 0, env: {}, log() {}, onExit() {},
    });
    await setImmediate();
    const child = children.at(-1);
    child.emit('message', { type: 'secrets:read' });
    await setImmediate();
    assert.deepEqual(child.sent, []);
    return { boot, child, gate };
  };
  const media = { path: 'new-path', dir: 'bundled' };
  const first = await start();
  first.gate.resolve(media);
  await setImmediate();
  assert.deepEqual(first.child.sent, [{ type: 'secrets', media }]);
  first.child.emit('message', { type: 'ready' });
  await first.boot;
  const failed = await start();
  failed.gate.reject(new Error('media unavailable'));
  await assert.rejects(failed.boot, /media unavailable/);
  assert.equal(failed.child.killed, true);
  assert.deepEqual(failed.child.sent, []);
  const quitting = await start(() => true);
  quitting.gate.resolve(media);
  await assert.rejects(quitting.boot, /cancelled/);
  assert.equal(quitting.child.killed, true);
  assert.deepEqual(quitting.child.sent, []);
  const cancelled = await start();
  cancelled.child.emit('exit', 1);
  await assert.rejects(cancelled.boot, /stopped/);
  cancelled.gate.resolve(media);
  await setImmediate();
  assert.deepEqual(cancelled.child.sent, []);
});
