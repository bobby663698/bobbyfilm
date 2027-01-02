/** A real board → local post → saved category → intentional reuse, with model calls disabled. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

test('a canvas workflow reaches the local directory, then imports a copy without running it', { timeout: 120000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bf-creator-roundtrip-'));
  const previous = { ...process.env };
  const editorHome = join(root, 'home');
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE']) {
    process.env['BOBBYFILM_' + name] = name.endsWith('HOME') ? editorHome : join(root, name);
  }
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
  process.env.BOBBYFILM_NO_UPDATE_CHECK = '1';
  delete process.env.BOBBYFILM_CREATORS_URL;
  delete process.env.BOBBYFILM_CREATOR_KEY;
  let browser, editor;
  t.after(async () => {
    await browser?.close();
    await editor?.close();
    for (const key of Object.keys(process.env).filter((k) => k.startsWith('BOBBYFILM_'))) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const { filmHtml } = await import('../../plugins/film/lib/film-doc.mjs');
  const { showWorkbench } = await import('../../packages/bobbyfilm/editor/show-workbench.mjs');
  const { openProject } = await import('../../packages/bobbyfilm/editor/server/projects.mjs');
  const { startEditor } = await import('../../packages/bobbyfilm/editor/server/server.mjs');
  const folder = join(root, 'LIBRARY', 'Creator');
  await mkdir(join(folder, '.bobbyfilm'), { recursive: true });
  await writeFile(join(folder, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
  const boardFile = join(folder, '.bobbyfilm', 'canvas.json');
  await writeFile(boardFile, JSON.stringify({ nodes: [], edges: [] }));
  const project = await openProject(folder);
  editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BOBBYFILM_TEST_CHROME || undefined,
    args: ['--use-angle=swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, locale: 'en-US', reducedMotion: 'reduce' });
  const errors = [];
  const generated = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== editor.origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return route.abort();
    if (route.request().method() === 'POST' && /\/(make|generate|chat)(\/|$)/.test(pathname)) {
      generated.push(pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem('bobbyfilm.language', 'en');
    window.bobbyfilmHost = { version: 1, name: 'Test' };
  });
  page.setDefaultTimeout(12000);
  const shot = async (label) => {
    const out = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;
    if (out) {
      await mkdir(out, { recursive: true });
      await page.screenshot({ path: join(out, label + '.png') });
    }
  };
  try {
    await page.goto(editor.origin + '/projects/' + project.id + '?key=' + editor.key);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    const canvas = page.locator('[data-editor-canvas][data-canvas-ready="1"]');
    await canvas.locator('[data-canvas-mode="workflow"]').click();
    await canvas.locator('[data-workflow-idea]').fill('Open on a copper kettle\nCut to steam');
    await canvas.locator('[data-workflow-create]').click();
    await canvas.locator('summary').filter({ hasText: 'Save and share' }).click();
    await canvas.getByPlaceholder('Workflow name').fill('Kettle storyboard');
    await canvas.getByText('Share draft', { exact: true }).click();
    const modal = page.locator('[data-creator-dialog]');
    await modal.locator('input[name="name"]').fill('Test filmmaker');
    await modal.getByText('Save', { exact: true }).click();
    await modal.locator('input[name="reuse"]').waitFor();
    assert.match(await modal.innerText(), /copper kettle/);
    await shot('01-review');
    assert.equal(JSON.parse(await readFile(join(editorHome, 'creator-library', 'creators-v1.json'), 'utf8')).posts.length, 0);
    await modal.locator('input[name="reuse"]').check();
    await modal.locator('form button').last().click();
    const directory = page.locator('[data-creator-directory]');
    const work = directory.locator('article').filter({ hasText: 'Kettle storyboard' });
    await work.waitFor();
    await work.getByRole('button', { name: 'Save to folder' }).click();
    await modal.locator('input[name="folder"]').fill('Storyboards');
    await modal.getByText('Save here', { exact: true }).click();
    await directory.getByText('Saved here', { exact: true }).click();
    await directory.locator('select[aria-label="Save to folder"]').selectOption({ label: 'Storyboards' });
    await shot('02-directory');
    await work.getByText('Kettle storyboard', { exact: true }).click();
    const copy = modal.getByText('Use on canvas', { exact: true });
    await copy.waitFor();
    const before = (await readBoard()).nodes.length;
    assert.ok(before > 0);
    await page.route('**/api/creator-hub*', (route) => route.abort(), { times: 1 });
    await copy.click();
    await modal.getByRole('alert').waitFor();
    assert.equal((await readBoard()).nodes.length, before, 'a stale preview cannot authorize a copy');
    await copy.click();
    await canvas
      .locator('select[aria-label="Workflow group"] option')
      .filter({ hasText: 'Kettle storyboard' })
      .waitFor({ state: 'attached' });
    await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
    await shot('03-copy');
    const until = Date.now() + 8000;
    while ((await readBoard()).nodes.length !== before * 2 && Date.now() < until) await delay(80);
    assert.equal((await readBoard()).nodes.length, before * 2, 'the imported group was persisted');
    await page.reload();
    await page.locator('[data-work-mode]').first().waitFor();
    await showWorkbench(page, 'canvas');
    if ((await canvas.locator('[data-canvas-mode="workflow"]').getAttribute('aria-pressed')) !== 'true')
      await canvas.locator('[data-canvas-mode="workflow"]').click();
    await canvas
      .locator('select[aria-label="Workflow group"] option')
      .filter({ hasText: 'Kettle storyboard' })
      .waitFor({ state: 'attached' });
    assert.equal((await readBoard()).nodes.length, before * 2);
    assert.deepEqual(generated, []);
    assert.deepEqual(errors, []);
  } catch (error) {
    await shot('failure').catch(() => {});
    console.error(errors.slice(0, 4), (await page.locator('body').innerText()).slice(-850));
    throw error;
  }
  async function readBoard() {
    return JSON.parse(await readFile(boardFile, 'utf8'));
  }
});
