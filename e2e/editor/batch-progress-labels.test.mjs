/** Real-browser check that batch progress separates processed tasks from delivered outputs (UX-3, DS13). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test('a finished batch with one success and one failure shows processed 2/2 and delivered 1', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-ux3-progress-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    for (const name of ['Alpha', 'Bravo']) {
      const root = join(process.env.BOBBYFILM_LIBRARY, name);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      await openProject(root);
    }
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      window.bobbyfilmHost = {
        version: 1,
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        settings: { onOpen: () => () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    await page.route('**/api/plugins/film/batches', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON();
      const batch = {
        id: body.batchId,
        folder: join(scratch, 'exports'),
        tasks: body.targets.map((t, i) => ({
          taskId: `t${i}`, project: t,
          status: i === 0 ? 'done' : 'failed',
          error: i === 0 ? null : 'encoder refused',
          elapsedMs: 1000,
        })),
      };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ batch }) });
    });
    await page.route('**/api/plugins/film/batches/*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const body = await route.fetch().then((r) => r.json()).catch(() => ({}));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body.batch ? body : { batch: { id: 'x', folder: '', tasks: [] } }) });
    });

    await page.goto(`${editor.origin}/?key=${editor.key}`);
    const dialog = page.getByRole('region', { name: /^(Resource center|资源中心)$/ });
    await dialog.waitFor();
    await dialog.getByRole('option', { name: 'Alpha', exact: true }).click();
    await dialog.getByRole('option', { name: 'Bravo', exact: true }).click({ modifiers: ['Control'] });
    await dialog.getByRole('button', { name: 'Export selected' }).click();
    const sheet = page.getByRole('dialog', { name: 'Export selected projects' });
    await sheet.waitFor();
    await sheet.getByRole('button', { name: 'Export 2 projects' }).click();
    await sheet.getByText('Processed').waitFor();
    assert.match(await sheet.innerText(), /Processed 2 \/ 2/, 'the counter shows processed tasks, not the delivered fraction');
    assert.match(await sheet.innerText(), /Delivered 1/, 'delivered outputs are labelled separately');
    assert.match(await sheet.innerText(), /Failed 1/, 'the failure remains explicit');
    const width = await sheet.locator('[style*="width:"]').evaluateAll((els) => els.map((e) => e.style.width).find((w) => w === '100%'));
    assert.equal(width, '100%', 'the processed bar reaches 100% when every task has ended');
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'UX-3-batch-progress.png'), fullPage: false });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
