/**
 * DS22 in a real browser: the chat's composer keeps Send and Stop as two separate buttons while a turn runs.
 *
 *   · idle, no draft: only Send, disabled;
 *   · a message is sent and the turn runs: Stop shows, Send is gone, the composer is empty;
 *   · a draft typed while the turn runs: Stop stays and Send joins it (the draft never turns Stop into Send);
 *   · clicking Stop cancels the running turn, keeps the draft, and does not send it;
 *   · clicking Send then sends that kept draft as the next turn;
 *   · when the turn ends by itself, Stop goes and Send is back (disabled with an empty composer).
 *
 * The page is the chat alone (apps/desktop/chat/test-page), the real chat mounted over a scripted bridge; the
 * scripted agent keeps its prompt pending until the test ends it or the chat cancels it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const pageDir = join(repo, 'apps/desktop/chat/test-page');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

/** The built chat test page: BOBBYFILM_TEST_CHAT_DIR when given, else built here from source. */
function pageDirToServe() {
  if (process.env.BOBBYFILM_TEST_CHAT_DIR) return process.env.BOBBYFILM_TEST_CHAT_DIR;
  const vite = join(repo, 'apps/desktop/node_modules/vite/bin/vite.js');
  const built = spawnSync(process.execPath, [vite, 'build', '--config', join(pageDir, 'vite.config.ts')], {
    cwd: join(repo, 'apps/desktop'),
    encoding: 'utf8',
  });
  assert.equal(built.status, 0, `chat test page build failed:\n${built.stdout}\n${built.stderr}`);
  return join(pageDir, 'dist');
}

function serveStatic(dir) {
  const root = resolve(dir);
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    /* Editor's API is not part of this page: the chat asks it for notes and audio folders and copes with none */
    if (pathname.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const rel = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)).replace(/^[/\\]+/, '');
    const file = resolve(root, rel);
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

test(
  'DS22: while a turn runs Stop stays and a non-empty draft brings Send beside it; stopping keeps the draft and sends nothing',
  { timeout: 120_000 },
  async () => {
    const server = await serveStatic(pageDirToServe());
    let browser;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 900, height: 720 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const editor = page.locator('[data-prompt-editor]');
      const stop = page.locator('[data-composer-stop]');
      const send = page.locator('[data-composer-send]');
      await page.locator('[data-prompt-shell]').waitFor();
      await editor.waitFor();

      const probe = (fn) => page.evaluate(fn);
      const draft = async () => (await editor.innerText()).trim();
      const typeDraft = async (text) => {
        await editor.click();
        await page.keyboard.type(text, { delay: 5 });
      };
      const waitStopGone = () => page.waitForFunction(() => !document.querySelector('[data-composer-stop]'));
      const waitStopShown = () => stop.waitFor({ state: 'visible' });

      /* 1. idle, nothing written: only Send, disabled */
      assert.equal(await stop.count(), 0, 'no Stop button before a turn runs');
      assert.equal(await send.count(), 1, 'Send is there');
      assert.equal(await send.isDisabled(), true, 'Send waits for a draft');

      /* 2. write and send: the turn runs, Stop replaces Send and the composer is emptied */
      await typeDraft('Make the cut shorter');
      await page.waitForFunction(() => {
        const button = document.querySelector('[data-composer-send]');
        return Boolean(button && !button.disabled);
      });
      await send.click();
      await waitStopShown();
      await page.waitForFunction(() => window.__ds22.promptCalls.length === 1);
      assert.equal(await send.count(), 0, 'no Send while the turn runs and the composer is empty');
      assert.equal(await draft(), '', 'sending empties the composer');
      assert.equal(await stop.getAttribute('aria-label'), 'Stop task');
      const calls = await probe(() => ({
        startCalls: window.__ds22.startCalls,
        promptCalls: window.__ds22.promptCalls,
        cancelCalls: window.__ds22.cancelCalls,
      }));
      assert.equal(calls.startCalls.length, 1, 'the agent session started once');
      assert.deepEqual(calls.startCalls[0], { agent: 'claude', cwd: 'C:/ds22/project' });
      assert.equal(calls.promptCalls.length, 1, 'one prompt sent');
      assert.equal(calls.promptCalls[0].key, 'ds22-key');
      assert.equal(calls.promptCalls[0].text, 'Make the cut shorter');
      assert.equal(typeof calls.promptCalls[0].turnId, 'string', 'the prompt names its turn');

      /* 3. a draft while the turn runs: Stop stays and Send appears beside it */
      await typeDraft('Keep this draft');
      await send.waitFor({ state: 'visible' });
      assert.equal(await draft(), 'Keep this draft');
      assert.equal(await stop.count(), 1, 'Stop stays while the turn runs');
      assert.equal(await stop.isVisible(), true, 'Stop is visible');
      assert.equal(await send.count(), 1, 'Send appears for the draft');
      assert.equal(await send.isEnabled(), true, 'Send is enabled for the draft');
      assert.equal(await send.getAttribute('aria-label'), 'Send edit instruction', 'Send keeps its own meaning');
      const separate = await page.evaluate(() => {
        const stopButton = document.querySelector('[data-composer-stop]');
        const sendButton = document.querySelector('[data-composer-send]');
        return { both: Boolean(stopButton && sendButton), different: stopButton !== sendButton };
      });
      assert.deepEqual(separate, { both: true, different: true }, 'Stop and Send are two separate buttons');

      /* 4. clicking Stop cancels the turn, keeps the draft and sends nothing */
      await stop.click();
      await waitStopGone();
      const afterStop = await probe(() => ({
        cancelCalls: window.__ds22.cancelCalls,
        promptCalls: window.__ds22.promptCalls,
      }));
      assert.equal(afterStop.cancelCalls.length, 1, 'Stop cancelled the running turn');
      assert.equal(afterStop.cancelCalls[0].key, 'ds22-key');
      assert.equal(afterStop.cancelCalls[0].turnId, calls.promptCalls[0].turnId, 'Stop cancels the turn that was running');
      assert.equal(afterStop.promptCalls.length, 1, 'Stop did not send the draft');
      assert.equal(await draft(), 'Keep this draft', 'Stop keeps the draft');
      assert.equal(await stop.count(), 0, 'Stop goes once the turn is over');
      assert.equal(await send.count(), 1, 'Send stays for the kept draft');
      assert.equal(await send.isEnabled(), true, 'the kept draft can be sent');

      /* 5. clicking Send sends that draft as the next turn */
      await send.click();
      await waitStopShown();
      await page.waitForFunction(() => window.__ds22.promptCalls.length === 2);
      const second = await probe(() => ({ promptCalls: window.__ds22.promptCalls, cancelCalls: window.__ds22.cancelCalls }));
      assert.equal(second.promptCalls.length, 2, 'the kept draft was sent as a second prompt');
      assert.equal(second.promptCalls[1].text, 'Keep this draft');
      assert.notEqual(second.promptCalls[1].turnId, second.promptCalls[0].turnId, 'a new turn of its own');
      assert.equal(second.cancelCalls.length, 1, 'sending did not cancel anything');
      assert.equal(await draft(), '', 'the second send empties the composer');
      assert.equal(await send.count(), 0, 'no Send while the second turn runs');

      /* 6. the turn ends by itself: Stop goes, Send comes back disabled with the composer empty */
      await probe(() => window.__ds22.finishTurn());
      await waitStopGone();
      assert.equal(await stop.count(), 0);
      assert.equal(await send.count(), 1);
      assert.equal(await send.isDisabled(), true, 'an empty composer cannot send');
      assert.equal(await draft(), '');

      assert.deepEqual(errors, [], 'no page errors');
    } finally {
      await browser?.close().catch(() => {});
      await new Promise((done) => server.close(done));
    }
  },
);
