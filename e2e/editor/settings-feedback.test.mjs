/** Real-browser check of settings failure states and retry (UX-3, DS07/DS08). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test('failed problem reads and cache clears show their own error and retry, not a success or empty state', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-ux3-feedback-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      window.openAccountSettings = () => window.dispatchEvent(new CustomEvent('bobbyfilm-test-open-settings'));
      window.bobbyfilmHost = {
        version: 1,
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        settings: { onOpen: (listener) => { window.addEventListener('bobbyfilm-test-open-settings', listener); return () => {}; } },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });

    let failProblems = true;
    let failClear = true;
    await page.route(/\/api\/diagnostics\/problems(?:\?|$)/, async (route) => {
      if (failProblems) await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'problems unavailable' }) });
      else await route.continue();
    });
    await page.route(/\/api\/storage(?:\?|$)/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, clearable: 5_000_000, total: 8_000_000 } });
    });
    await page.route(/\/api\/storage\/clear(?:\?|$)/, async (route) => {
      if (failClear) await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'disk busy' }) });
      else await route.continue();
    });

    await page.goto(`${editor.origin}/?key=${editor.key}`);
    await page.evaluate(() => window.openAccountSettings());
    const settings = page.getByRole('dialog').first();
    await settings.waitFor();

    /* DS08: a failed cache clear must not look like nothing happened or like a successful clear */
    await settings.locator('[data-storage-row]').click();
    const clear = settings.getByRole('button', { name: 'Clear cache', exact: true });
    await clear.waitFor();
    await clear.click();
    const clearError = settings.locator('[data-storage-clear-error]');
    await clearError.waitFor();
    assert.match(await clearError.innerText(), /Couldn’t clear|Could not clear|clear the cache/i);
    assert.equal(await settings.getByText(/Cleared /).count(), 0, 'a failed clear does not report freed space');
    assert.equal(await settings.getByRole('button', { name: 'Try again', exact: true }).count(), 1, 'failed clear offers retry');
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'UX-3-clear-failed.png'), fullPage: false });
    failClear = false;
    await settings.getByRole('button', { name: 'Try again', exact: true }).click();
    await settings.getByText(/Cleared /).waitFor();

    /* DS07: a failed problem read must not say "No problems" */
    await settings.getByRole('textbox', { name: 'Search', exact: true }).fill('');
    await settings.getByRole('button', { name: 'Developer', exact: true }).click();
    const problemsError = settings.locator('[data-problems-error]');
    await problemsError.waitFor();
    assert.match(await problemsError.innerText(), /Couldn’t read|Could not read/i);
    assert.equal(await settings.getByText('No problems in the last two weeks.').count(), 0, 'a failed read does not claim there are no problems');
    failProblems = false;
    await problemsError.getByRole('button', { name: 'Try again', exact: true }).click();
    await settings.getByText('No problems in the last two weeks.').waitFor();

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
