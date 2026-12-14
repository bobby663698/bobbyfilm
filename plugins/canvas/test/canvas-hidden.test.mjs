import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';
import { showWorkbench } from 'bobbyfilm/testing/show-workbench';

test('back on the edit, nothing of the canvas shows over the panes, and it comes back as it was', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-canvas-hidden-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Board');
    await mkdir(join(root, '.bobbyfilm'), { recursive: true });
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await writeFile(join(root, '.bobbyfilm', 'canvas.json'), JSON.stringify({ nodes: [{ id: 'n1', x: 0, y: 0, w: 350, h: 200, text: 'A note on the board' }], edges: [] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    const mode = (name) => page.locator(`[data-work-mode="${name}"]`);
    const node = page.locator('.react-flow__node').filter({ hasText: 'A note on the board' });
    const shows = () => node.evaluate((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
    /* Attached is earlier than measured and fitted: wait for the canvas to have actually painted its note. */
    const waitShown = () => page.waitForFunction(() => [...document.querySelectorAll('.react-flow__node')].some((el) =>
      el.textContent.includes('A note on the board') && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })));

    await mode('cut').waitFor();
    await showWorkbench(page, 'canvas');
    await node.waitFor({ state: 'attached', timeout: 30_000 });
    await waitShown();
    assert.equal(await shows(), true, 'on the canvas');

    await showWorkbench(page, 'cut');
    assert.equal(await node.count(), 1, 'kept as it was left');
    assert.equal(await shows(), false, 'on the edit');

    await showWorkbench(page, 'canvas');
    await waitShown();
    assert.equal(await shows(), true, 'on the canvas again');
  } finally {
    await browser?.close();
    await editor?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
