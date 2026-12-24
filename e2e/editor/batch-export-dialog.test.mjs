/** Real-browser check of the batch export sheet above the projects window (P0-1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test(
  'batch export sheet is clickable, freezes the parent selection, and submits one frozen batch',
  { timeout: 120_000 },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-batch-dialog-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    let editor, browser;
    try {
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      for (const name of ['Alpine launch', 'Brand story', 'Coastal journal']) {
        const root = join(process.env.BOBBYFILM_LIBRARY, name);
        await mkdir(root, { recursive: true });
        await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
        await openProject(root);
      }
      editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
        window.bobbyfilmHost = {
          version: 1,
          conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
          settings: { onOpen: (listener) => { window.openAccountSettings = listener; return () => {}; } },
          tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
        };
      });
      const batches = [];
      await page.route('**/api/plugins/film/batches', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        const body = route.request().postDataJSON();
        batches.push(body);
        const batch = {
          id: body.batchId,
          folder: process.env.EXPORTS ?? 'exports',
          tasks: body.targets.map((t, i) => ({ taskId: `t${i}`, project: t, status: 'waiting' })),
        };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ batch }) });
      });
      await page.goto(`${editor.origin}/?key=${editor.key}`);
      const dialog = page.getByRole('region', { name: /^(Resource center|资源中心)$/ });
      await dialog.waitFor();
      const item = (name) => dialog.getByRole('option', { name, exact: true });
      await item('Alpine launch').click();
      await item('Brand story').click({ modifiers: ['Control'] });
      assert.equal(await dialog.locator('[data-browser-item][aria-selected=true]').count(), 2);

      await dialog.getByRole('button', { name: 'Export selected' }).click();
      const sheet = page.getByRole('dialog', { name: 'Export selected projects' });
      await sheet.waitFor();
      assert.equal(await dialog.getAttribute('inert'), '', 'the parent window must be inert while the sheet is open');
      assert.equal(await sheet.getByText('Alpine launch').count(), 1);
      assert.equal(await sheet.getByText('Brand story').count(), 1);
      assert.equal(await sheet.getByText('Coastal journal').count(), 0);
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P0-1-batch-sheet.png'), fullPage: false });

      /* every preset and Cancel must be really clickable, not covered by the parent window */
      for (const label of ['720p', '1080p', '1080p (high)']) {
        await sheet.getByRole('button', { name: label, exact: true }).click({ timeout: 3000 });
      }
      await sheet.getByRole('button', { name: 'Cancel', exact: true }).last().click({ timeout: 3000 });
      await sheet.waitFor({ state: 'hidden' });
      assert.equal(batches.length, 0, 'Cancel creates no batch');
      assert.equal(await dialog.getAttribute('inert'), null, 'the parent window is usable again');
      assert.equal(await dialog.locator('[data-browser-item][aria-selected=true]').count(), 2, 'the selection is preserved');

      /* reopen from the same toolbar button, double-click start, only one batch with the two frozen names */
      const opener = dialog.getByRole('button', { name: 'Export selected' });
      await opener.click();
      await sheet.waitFor();
      const start = sheet.getByRole('button', { name: 'Export 2 projects' });
      await start.click();
      await start.click({ force: true }).catch(() => {});
      await sheet.getByText('Processed').waitFor();
      assert.equal(batches.length, 1, 'double click must not create a second batch');
      assert.deepEqual(batches[0].targets.map((t) => t.name), ['Alpine launch', 'Brand story']);
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      assert.deepEqual(errors, []);
    } finally {
      if (browser) await browser.close();
      if (editor) await editor.close?.();
      for (const name of names) delete process.env[`BOBBYFILM_${name}`];
      for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
      await rm(scratch, { recursive: true, force: true });
    }
  },
);
