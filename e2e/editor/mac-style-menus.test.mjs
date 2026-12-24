/** Real-browser check of Mac-style context-menu headings and live keycaps from the effective keymap (UX-4). */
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

test('right-click menus name their target and show keycaps from the effective keymap on both platforms', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-ux4-menus-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    const root = join(process.env.BOBBYFILM_LIBRARY, 'MacMenus');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#13b9b2"/></svg>');
    await writeFile(join(root, 'dot2.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#f2a513"/></svg>');
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
      stage: { w: 640, h: 360 },
      tracks: [{ clips: [
        { id: 'c1', src: 'dot.svg', time: [0, 1] },
        { id: 'c2', src: 'dot2.svg', time: [1, 2] },
      ] }],
    }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });

    const inspect = async ({ platform, scheme, splitKey, screenshot }) => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(({ platform }) => {
        Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
        if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      }, { platform });
      await page.route('**/api/prefs', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({ response, json: { ...body, keys: { scheme, custom: {} } } });
      });
      await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
      await page.locator('[data-work-mode]').first().waitFor();
      await showWorkbench(page, 'cut');
      const blocks = page.locator('[data-block-id]');
      await blocks.first().waitFor();
      await blocks.first().click({ button: 'right' });
      const heading = page.locator('[data-context-menu-heading]');
      await heading.waitFor();
      assert.match(await heading.innerText(), /dot\.svg/, `the menu names the clicked clip on ${platform}`);
      const menu = page.getByRole('menu');
      assert.match(await menu.innerText(), new RegExp(splitKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
        `the menu shows the effective split keycap ${splitKey} on ${platform} with scheme ${scheme}`);
      if (screenshot && screenshotDir) await page.screenshot({ path: join(screenshotDir, screenshot), fullPage: false });
      await page.keyboard.press('Escape');

      /* multi-selection names the count so the target is unambiguous */
      await blocks.first().click();
      await blocks.nth(1).click({ modifiers: ['Shift'] });
      await blocks.nth(1).click({ button: 'right' });
      await heading.waitFor();
      assert.match(await heading.innerText(), /2 clips/, `the menu says how many clips are targeted on ${platform}`);
      await page.keyboard.press('Escape');
      assert.deepEqual(errors, []);
      await page.close();
    };

    await inspect({ platform: 'Win32', scheme: 'bobbyfilm', splitKey: 'Ctrl+B', screenshot: 'UX-4-win-menu.png' });
    await inspect({ platform: 'MacIntel', scheme: 'bobbyfilm', splitKey: '⌘B', screenshot: 'UX-4-mac-menu.png' });
    await inspect({ platform: 'MacIntel', scheme: 'premiere', splitKey: '⌘K' });
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
