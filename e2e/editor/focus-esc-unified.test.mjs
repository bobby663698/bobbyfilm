/** Real-browser check of unified dialog/menu/focus/Esc/Enter behaviour (UX-2, focus-006/007, options-036). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { showWorkbench } from '../../packages/bobbyfilm/editor/show-workbench.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test('Enter opens and Esc closes one layer at a time, returning focus to the entry', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-ux2-focus-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Focus');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#13b9b2"/></svg>');
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c1', src: 'dot.svg', time: [0, 2] }] }] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      localStorage.setItem('bobbyfilm.devCapabilities', '1');
      window.openAccountSettings = () => window.dispatchEvent(new CustomEvent('bobbyfilm-test-open-settings'));
      const state = { open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => state.open ? Math.max(340, Math.min(state.preferredWidth, innerWidth - 640)) : 0;
      const place = () => {
        let col = document.getElementById('test-chat');
        if (!col && document.body) { col = document.createElement('aside'); col.id = 'test-chat'; col.dataset.editorHostPanel = ''; col.textContent = 'Conversation'; document.body.append(col); }
        if (col) { col.hidden = !state.open; col.style.cssText = `position:fixed;top:32px;bottom:0;${state.side}:0;width:${width()}px;background:#1c2024;color:#ddd;z-index:40;padding:20px;box-sizing:border-box`; }
      };
      window.bobbyfilmHost = { version: 1, name: 'Test',
        settings: { onOpen: (listener) => { window.addEventListener('bobbyfilm-test-open-settings', listener); return () => {}; } },
        panel: {
        label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; }, get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; },
        setOpen: (v) => { state.open = v; place(); }, setAssetsOpen: (v) => { state.assets = { ...state.assets, open: v }; place(); },
        setBounds: () => {}, setAssetsTop: () => {}, setWidth: (v) => { state.preferredWidth = v; place(); }, setPlacement: (n) => { Object.assign(state, n); place(); },
        onChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
      } };
      addEventListener('DOMContentLoaded', place); addEventListener('resize', place);
    });
    await page.route('**/api/plugins', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const plugins = body.plugins.map((plugin) => plugin.id === 'cut' ? { ...plugin, fixedLayout: false } : plugin);
      await route.fulfill({ response, json: { ...body, plugins } });
    });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    await page.locator('[data-work-mode]').first().waitFor();
    await showWorkbench(page, 'cut');
    await page.locator('[data-capability-toolbox-button]').waitFor();

    /* options-036 / focus-007: temporary capability panel opens on Enter, closes on Esc, focus returns to its entry */
    const toolbox = page.locator('[data-capability-toolbox-button]');
    await toolbox.focus();
    await page.keyboard.press('Enter');
    const panel = page.locator('[data-workspace-inspector][data-inspector-temporary]');
    await panel.waitFor();
    assert.ok((await panel.innerText()).trim().length > 0, 'the temporary panel renders its content');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-workspace-inspector][data-inspector-temporary]'));
    assert.equal(await toolbox.evaluate((el) => el === document.activeElement), true, 'Esc on the capability panel returns focus to the button that opened it');

    /* Esc eats only one layer: with a modal dialog above the temporary panel, Esc closes just the dialog */
    await toolbox.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-workspace-inspector][data-inspector-temporary]').waitFor();
    await page.evaluate(() => window.openAccountSettings());
    const settings = page.getByRole('dialog', { name: 'General', exact: true });
    await settings.waitFor();
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-workspace-inspector][data-inspector-temporary]').count(), 1, 'Esc closes only the dialog, keeping the temporary panel');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-workspace-inspector][data-inspector-temporary]'));
    assert.equal(await toolbox.evaluate((el) => el === document.activeElement), true, 'the second Esc closes the temporary panel and returns focus');

    /* typing inside the temporary panel keeps Esc (IME / text editing has priority) */
    await toolbox.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-workspace-inspector][data-inspector-temporary]').waitFor();
    const textInput = page.locator('[data-workspace-inspector][data-inspector-temporary] input[type="text"], [data-workspace-inspector][data-inspector-temporary] input:not([type])').first();
    if (await textInput.count()) {
      await textInput.focus();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('[data-workspace-inspector][data-inspector-temporary]').count(), 1, 'Esc while typing does not dismiss the temporary panel');
      await page.locator('[data-capability-toolbox-button]').focus();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-workspace-inspector][data-inspector-temporary]'));
    } else {
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-workspace-inspector][data-inspector-temporary]'));
    }

    /* focus-006: layout editor opens via Enter on its trigger and Esc gives focus back to that trigger */
    const trigger = page.locator('[data-layout-trigger][aria-haspopup="dialog"]').first();
    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-layout-menu]').waitFor();
    await page.getByRole('button', { name: 'Edit layout', exact: true }).click();
    await page.locator('[data-workspace-editor]').waitFor();
    assert.equal(await page.locator('[data-workspace-editor]').evaluate((el) => el === document.activeElement || el.contains(document.activeElement)), true, 'layout editor takes focus');
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'UX-2-focus-layout.png'), fullPage: false });
    await page.keyboard.press('Escape');
    await page.locator('[data-workspace-editor]').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-layout-trigger') === true, null, { timeout: 5000 });
    assert.equal(await trigger.evaluate((el) => el === document.activeElement), true, 'layout editor Esc returns focus to its entry button');

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
