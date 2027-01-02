import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createPrograms } from './local-programs.mjs';
import { createConnectors } from './connectors.mjs';
import { launch, closeBrowsers } from 'bobbyfilm/browser';

// Each test file has its own process. Hold an actual dynamic import or tool listing at a known
// point, without opening network connections, starting external programs or reading credentials.
test('cancellation during deferred startup never starts or reconnects a retired operation', { timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'bf-optional-tools-'));
  const dependencies = new Set(['@earendil-works/pi-mcp', '@earendil-works/pi-mcp/oauth', 'playwright-core']);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (dependencies.has(name)) return { url: 'test:' + name, shortCircuit: true };
      return next(name, context);
    },
    load(url, context, next) {
      if (!url.startsWith('test:')) return next(url, context);
      const source = url === 'test:playwright-core' ? `
        await globalThis.gate.wait();
        export const chromium = { launch() { globalThis.gate.launch++; throw Error('unexpected launch'); } };
      ` : `
        export class StdioTransport { async close() {} }
        export class StreamableHttpTransport {}
        export class McpOAuthProvider {}
        export const adaptOAuthProvider = () => ({});
        export const authorizeMcp = async () => 'AUTHORIZED';
        export class OAuthCallbackServer {
          static async listen() { return { redirectUrl: 'http://localhost/', close: async () => {} }; }
        }
        export class McpClient {
          onClose() {}
          async connect() {}
          async listTools() { await globalThis.gate.wait(); return []; }
          async callTool() { globalThis.gate.calls++; }
          async close() {}
        }
      `;
      return { format: 'module', shortCircuit: true, source };
    },
  });
  t.after(() => {
    hooks.deregister();
    delete globalThis.gate;
    rmSync(home, { recursive: true, force: true });
  });
  function gate() {
    const arrived = Promise.withResolvers(), release = Promise.withResolvers();
    return globalThis.gate = {
      launch: 0, calls: 0, entered: arrived.promise, finish: release.resolve,
      wait() { arrived.resolve(); return release.promise; },
    };
  }

  const browser = gate();
  const opening = launch({ args: ['--use-angle=default'] });
  await browser.entered;
  await closeBrowsers();
  browser.finish();
  await assert.rejects(opening, /cancelled/);
  assert.equal(browser.launch, 0);

  const local = gate();
  let started = 0;
  const programs = createPrograms({ onStart: () => { started++; } });
  const invoke = programs.call('test', { command: 'mock', args: [], env: {} }, 'test', {}, 100);
  await local.entered;
  const stopping = programs.stop('test');
  local.finish();
  await assert.rejects(invoke, /cancelled/);
  await stopping;
  assert.deepEqual([started, local.calls], [0, 0]);

  const forbidden = () => { throw Error('unexpected request'); };
  const hub = createConnectors({
    dataDir: home, defs: async () => [{ id: 'test', url: 'https://example.invalid' }],
    seal: s => Buffer.from(s), unseal: b => b.toString(), fetch: forbidden, openExternal: forbidden,
  });
  try {
    for (const mode of ['disconnect', 'replace', 'success']) {
      const check = gate();
      const first = hub.connect('test');
      const active = mode === 'replace' ? hub.connect('test') : first;
      await check.entered;
      if (active !== first) assert.equal((await first).cancelled, true);
      assert.equal((await hub.states())[0].signingIn, true);
      if (mode === 'disconnect') hub.disconnect('test');
      if (mode === 'replace') hub.cancel('test');
      check.finish();
      assert.equal((await active).ok, mode === 'success');
      assert.equal(existsSync(join(home, 'connectors', 'test.json')), mode === 'success');
    }
  } finally { await hub.close(); }
});
