import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* a browser draws no HEIC: the tiles and the viewers draw the pictures the film's server makes of one */
test('a HEIC photo is drawn small and opens large in the project, another project and the library; what is downloaded is the photo itself', {
  timeout: 120_000, skip: process.platform !== 'darwin' ? 'HEIC is read with macOS' : !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-heic-viewer-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const photo = join(scratch, 'photo.HEIC');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240', '-frames:v', '1', join(scratch, 'photo.png')]);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(scratch, 'photo.png'), '--out', photo], { stdio: 'ignore' });
    const project = async (name) => {
      const root = join(process.env.BOBBYFILM_LIBRARY, name);
      await mkdir(join(root, 'assets'), { recursive: true });
      await copyFile(photo, join(root, 'assets', `${name}.HEIC`));
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      return openProject(root);
    };
    const other = await project('Other');
    const open = await project('Open');
    await mkdir(process.env.BOBBYFILM_SAVED, { recursive: true });
    await copyFile(photo, join(process.env.BOBBYFILM_SAVED, 'Kept.HEIC'));
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    await page.addInitScript(() => {
      localStorage.setItem('bobbyfilm.language', 'en');
      localStorage.setItem('bobbyfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
    });
    await page.goto(`${editor.origin}/projects/${open.id}?key=${editor.key}`);
    const drawer = page.locator('[data-editor-library]');
    const line = (key) => drawer.locator(`[data-rail-line="${key}"]`);
    /* the photo's tile drawn, then the photo opened, and the size it is drawn at in the viewer (none: the viewer could not draw it) */
    const opens = async (name, viewer) => {
      const tile = `[data-editor-library] [data-media-path$="${name}.HEIC"]`;
      await page.waitForFunction((at) => [...document.querySelectorAll(`${at} img`)].some((img) => img.naturalWidth > 0), tile);
      await page.locator(tile).dblclick();
      await page.waitForFunction((at) => document.querySelector(at)?.naturalWidth > 0, viewer);
      assert.deepEqual(await page.locator(viewer).evaluate((img) => [img.naturalWidth, img.naturalHeight]), [320, 240], name);
    };
    const inCut = 'img[data-asset-preview-control]';

    await line('project').waitFor();
    await opens('Open', inCut);
    const bytes = await (await page.request.get(await page.locator('a[download="Open.HEIC"]').getAttribute('href'))).body();
    assert.deepEqual(bytes, await readFile(photo));

    await drawer.locator('[data-rail-section="other-projects"] > button[aria-expanded]').click();
    await line(`other:${other.id}`).click();
    await opens('Other', '[data-asset-viewer] main img');
    await page.locator('[data-viewer-bar] button').click();

    await line('library:all').click();
    await opens('Kept', inCut);
  } finally {
    await browser?.close();
    await editor?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
