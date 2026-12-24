/** Real-browser check that a narrow window gives its room back to the picture and restores the side panel (P1-6). */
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

test('a narrow window folds the inactive conversation to protect the preview, and restores it when wide again', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-narrow-layout-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Narrow');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#13b9b2"/></svg>');
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c1', src: 'dot.svg', time: [0, 2] }] }] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      const state = { open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => state.open ? Math.max(340, Math.min(state.preferredWidth, innerWidth - 640)) : 0;
      const snapshot = () => ({ ...state, width: width(), assets: { ...state.assets } });
      const place = () => {
        let col = document.getElementById('test-chat');
        if (!col && document.body) { col = document.createElement('aside'); col.id = 'test-chat'; col.dataset.editorHostPanel = ''; col.textContent = 'Conversation'; document.body.append(col); }
        if (col) { col.hidden = !state.open; col.style.cssText = `position:fixed;top:32px;bottom:0;${state.side}:0;width:${width()}px;background:#1c2024;color:#ddd;z-index:40;padding:20px;box-sizing:border-box`; }
        for (const l of listeners) l(snapshot());
      };
      window.bobbyfilmHost = { version: 1, name: 'Test', panel: {
        label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; }, get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; },
        setOpen: (v) => { state.open = v; place(); }, setAssetsOpen: (v) => { state.assets = { ...state.assets, open: v }; place(); },
        setBounds: () => {}, setAssetsTop: () => {}, setWidth: (v) => { state.preferredWidth = v; place(); }, setPlacement: (n) => { Object.assign(state, n); place(); },
        onChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
      } };
      addEventListener('DOMContentLoaded', place); addEventListener('resize', place);
    });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    await page.locator('[data-work-mode]').first().waitFor();
    await showWorkbench(page, 'cut');
    const chat = page.locator('#test-chat');
    assert.equal(await chat.isHidden(), false, 'the conversation starts open on a wide window');

    await page.setViewportSize({ width: 900, height: 640 });
    await page.waitForFunction(() => document.querySelector('#test-chat')?.hidden === true, null, { timeout: 8000 });
    const fpsHits = await page.evaluate(() => [...document.querySelectorAll('button')]
      .filter((b) => /Frame rate/i.test(b.getAttribute('aria-label') || b.textContent || ''))
      .map((b) => {
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !!(top && b.contains(top));
      }));
    assert.ok(fpsHits.length >= 2 && fpsHits.every(Boolean), 'both frame-rate controls are hittable');
    await page.locator('[data-block-id]').first().click();
    await page.waitForTimeout(300);
    const narrow = await page.evaluate(() => {
      const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
      return { viewer: rect('[data-viewer-picture]'), inspector: rect('[data-film-inspector]') };
    });
    assert.ok(narrow.viewer.w >= 500, `preview keeps its room at 900x640 (got ${narrow.viewer.w})`);
    assert.ok(narrow.inspector.w >= 350, `the inspector keeps its comfortable width (got ${narrow.inspector.w})`);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-6-narrow-preview.png'), fullPage: false });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(() => document.querySelector('#test-chat')?.hidden === false);
    assert.equal(await chat.isHidden(), false, 'the conversation returns when the window widens');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  }
});
