/** Real-browser check of Settings search, separate project counts and the compact multi-select toolbar (UX-1). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test('Settings search finds About, and the project browser keeps counts and multi-select actions usable', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-ux1-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']) {
      const root = join(process.env.BOBBYFILM_LIBRARY, name);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      await openProject(root);
    }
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
    await page.goto(`${editor.origin}/?key=${editor.key}`);
    const region = page.getByRole('region', { name: /^(Resource center|资源中心)$/ });
    await region.waitFor({ timeout: 8000 }).catch(async (e) => {
      throw e;
    });

    /* settings search must match a heading that is actually visible on the General page */
    await page.evaluate(() => window.openAccountSettings());
    const settings = page.getByRole('dialog', { name: 'General', exact: true });
    await settings.waitFor();
    const search = settings.getByRole('textbox', { name: 'Search', exact: true });
    await search.fill('About');
    assert.equal(await settings.getByRole('button', { name: 'General', exact: true }).count(), 1, 'searching About finds General');
    assert.equal(await settings.getByText('No settings match').count(), 0);
    await search.fill('Storage');
    assert.equal(await settings.getByRole('button', { name: 'General', exact: true }).count(), 1, 'searching Storage still finds General');
    await settings.getByRole('button', { name: 'Done', exact: true }).click();

    const browserPane = page.locator('[data-project-browser]');
    const footer = () => browserPane.locator('[data-project-counts]').innerText();
    assert.match(await footer(), /5 projects · 0 folders · 5 exportable/);

    const item = (name) => browserPane.getByRole('option', { name, exact: true });
    await item('Alpha').click();
    await item('Bravo').click({ modifiers: ['Control'] });
    const bar = browserPane.locator('[data-project-batch-bar]');
    await bar.waitFor();
    assert.match(await bar.innerText(), /2 selected/);
    assert.equal(await bar.locator('[data-project-batch="export"]').isVisible(), true);
    assert.equal(await bar.locator('[data-project-batch="clear"]').isVisible(), true);
    assert.equal(await bar.locator('[data-project-batch="move"]').count(), 0, 'the secondary actions live in More');
    await bar.locator('[data-project-batch-more]').click();
    for (const label of ['Move to…', 'Add tag', 'Duplicate project', 'Remove from list']) {
      assert.equal(await page.getByRole('menuitem', { name: label, exact: true }).count(), 1, `More offers ${label}`);
    }
    assert.equal(await page.getByRole('menuitem', { name: /^Delete\b/ }).count(), 1, 'More offers Delete with its disk note');
    await page.keyboard.press('Escape');
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'UX-1-batch-toolbar.png'), fullPage: false });
    await bar.locator('[data-project-batch="clear"]').click();

    /* a folder is counted as a folder, not as a sixth project */
    const apiHeaders = { 'x-editor-key': editor.key, 'content-type': 'application/json' };
    const res = await fetch(`${editor.origin}/api/projects/folders`, { method: 'POST', headers: apiHeaders, body: JSON.stringify({ name: 'Clients' }) });
    assert.equal(res.status, 200);
    await page.reload();
    await region.waitFor();
    assert.match(await footer(), /5 projects · 1 folders · 5 exportable/);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
