/** Real-browser check of partial shortcut restore and global conflict handling (P1-2). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { showWorkbench } from '../../packages/bobbyfilm/editor/show-workbench.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { actionOf, keyPrefsOf, keyTableOf, keymapOf, platformCombo } from '../../packages/bobbyfilm/editor/ui/src/lib/keymap.ts';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test(
  'restoring Cut shortcuts resolves the global conflict, names the lost key and gives it back',
  { timeout: 120_000 },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-plugin-keys-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    let editor, browser;
    try {
      for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      const root = join(process.env.BOBBYFILM_LIBRARY, 'Keys');
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
      const project = await openProject(root);
      editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      });
      /* an imported/old custom scheme where work-mode wrongly owns split's Ctrl+B */
      const injected = { scheme: 'custom1', custom: { custom1: { base: 'bobbyfilm', keys: { 'work-mode': ['mod+b'] } } } };
      await page.route('**/api/prefs', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const original = await route.fetch();
        const body = await original.json();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...body, keys: injected }) });
      });
      await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
      await page.locator('[data-work-mode]').first().waitFor();
      await showWorkbench(page, 'cut');
      await page.locator('[data-plugin-settings="cut"]').click();
      const settings = page.getByRole('dialog', { name: 'Cut settings' });
      await settings.getByRole('navigation').getByRole('button', { name: 'Keyboard shortcuts' }).click();
      await settings.getByRole('button', { name: 'Restore defaults' }).click();
      const alert = settings.getByRole('alert');
      await alert.waitFor();
      assert.match(await alert.innerText(), /Back to the editor shown before/, 'the action that lost its last key is named');
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-2-keys-lost.png'), fullPage: false });

      await alert.getByRole('button', { name: 'Give their keys back' }).click();
      await alert.waitFor({ state: 'hidden' });
      await settings.getByRole('button', { name: 'Save', exact: true }).click();
      const prefs = await (await fetch(`${editor.origin}/api/prefs`, { headers: { 'x-editor-key': editor.key } })).json();
      const cut = JSON.parse(await readFile('plugins/cut/plugin.json', 'utf8')).extensions['dev.bobbyfilm'];
      const table = keyTableOf([{ ...cut.shortcuts, owner: 'cut' }]);
      const keymap = keymapOf(keyPrefsOf(prefs.keys), false, table);
      const seen = new Map();
      for (const [id, combos] of Object.entries(keymap)) for (const combo of combos) {
        const at = platformCombo(combo, false);
        assert.equal(seen.has(at), false, `${at} is used by both ${seen.get(at)} and ${id}`);
        seen.set(at, id);
      }
      assert.equal(actionOf({ key: 'b', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }, keymap, false), 'split');
      assert.equal(actionOf({ key: 'e', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }, keymap, false), 'work-mode');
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
