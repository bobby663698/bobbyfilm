import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

for (const [entry, deferred] of [
  ['./agents.mjs', ['@agentclientprotocol/sdk']],
  ['./connectors.mjs', ['@earendil-works/pi-mcp', '@earendil-works/pi-mcp/oauth']],
  ['bobbyfilm/browser', ['playwright-core']],
]) {
  test('loading ' + entry + ' for the home page skips optional protocols and renderers', () => {
    // Separate process so a previous import cannot hide eager evaluation in the module cache.
    const moduleURL = import.meta.resolve(entry);
    const script = `
      import { registerHooks } from 'node:module';
      const deferred = new Set(${JSON.stringify(deferred)});
      registerHooks({ resolve(name, context, next) {
        if (deferred.has(name)) throw Error('Loaded before use: ' + name);
        return next(name, context);
      } });
      await import(${JSON.stringify(moduleURL)});
    `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', windowsHide: true, timeout: 20_000,
    });
    assert.equal(res.status, 0, res.stderr || res.error?.message);
  });
}
