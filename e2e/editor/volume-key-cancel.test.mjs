/** Real-browser check that a cancelled volume-key drag writes nothing (CUT08). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { showWorkbench } from '../../packages/bobbyfilm/editor/show-workbench.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';

test('pointercancel and Esc during a volume-key drag restore the original curve with zero writes', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-cut08-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    const root = join(process.env.BOBBYFILM_LIBRARY, 'VolumeCancel');
    await mkdir(root, { recursive: true });
    const ffmpeg = 'D:/bobbyfilm/apps/desktop/.release/win-x64/runtime/ffmpeg/ffmpeg.exe';
    const made = spawnSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440',
      '-t', '2', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', join(root, 'bars.mp4')], { encoding: 'utf8' });
    assert.equal(made.status, 0, `ffmpeg setup: ${made.stderr?.slice(-400)}`);
    const doc = filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [
      { src: 'bars.mp4', sound: true, id: 'c1', time: [0, 2], overrides: [{ volume: [[0, 1], [1, 0.5], [2, 1]] }] },
    ] }] });
    await writeFile(join(root, 'bobbyfilm.html'), doc);
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const edits = [];
    await page.route('**/api/plugins/film/projects/*/edit', async (route) => {
      edits.push(route.request().method());
      return route.continue();
    });
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
    });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    await page.locator('[data-work-mode]').first().waitFor();
    await showWorkbench(page, 'cut');
    await page.locator('[data-block-id]').first().hover();
    const point = page.locator('[data-volume-key="1"] path').first();
    await point.waitFor();

    const dragAndCancel = async (cancel) => {
      const box = await point.boundingBox();
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx, cy - 40, { steps: 4 });
      await page.locator('[data-volume-keys-tip]').waitFor();
      if (cancel === 'pointercancel') {
        await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
      } else {
        await page.keyboard.press('Escape');
      }
      await page.mouse.up();
      await page.locator('[data-volume-keys-tip]').waitFor({ state: 'hidden' });
    };

    await dragAndCancel('pointercancel');
    await dragAndCancel('escape');
    assert.deepEqual(edits, [], 'a cancelled drag must send no film edit');
    assert.equal(await readFile(join(root, 'bobbyfilm.html'), 'utf8'), doc, 'the volume curve on disk is unchanged');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
