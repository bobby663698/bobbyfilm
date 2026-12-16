import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { showWorkbench } from '../../packages/bobbyfilm/editor/show-workbench.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml, readFilmFile } from '../../plugins/film/lib/film-doc.mjs';

test('review three speech suggestions, apply two, and undo both together', { timeout: 90000 }, async (t) => {
  const ffmpeg = process.env.BOBBYFILM_TEST_FFMPEG ?? 'ffmpeg';
  try { execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' }); }
  catch { t.skip('FFmpeg is needed for the test fixture'); return; }
  const scratch = await mkdtemp(join(tmpdir(), 'bf-speech-review-'));
  const keys = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'].map((part) => 'BOBBYFILM_' + part);
  const saved = keys.map((key) => process.env[key]);
  let editor, browser;
  try {
    for (const key of keys) process.env[key] = join(scratch, key.toLowerCase());
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Speech review');
    await mkdir(root, { recursive: true });
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=navy:s=320x240:r=30:d=8',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', join(root, 'take.mp4')]);
    const path = join(root, 'bobbyfilm.html');
    await writeFile(path, filmHtml({ stage: { w: 320, h: 240 }, tracks: [{ clips: [{ id: 'take', src: 'take.mp4', time: [0, 8] }] }] }));
    const readClips = async () => readFilmFile(await readFile(path, 'utf8')).doc.tracks[0].clips;
    const waitClips = async (count) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const clips = await readClips();
        if (clips.length === count) return clips;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail('Expected ' + count + ' persisted clips');
    };
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, executablePath: process.env.BOBBYFILM_TEST_CHROMIUM || undefined, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
    await page.addInitScript((launcher) => {
      if (window.top !== window) return;
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assetsTop: 0, assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => state.open && state.bounds ? state.bounds.width : state.open ? Math.max(340, Math.min(state.preferredWidth, innerWidth - 640)) : 0;
      const snapshot = () => ({ ...state, width: width(), assets: { ...state.assets } });
      const place = () => {
        let column = document.getElementById('test-chat');
        if (!column && document.body) { column = document.createElement('aside'); column.id = 'test-chat'; column.dataset.editorHostPanel = ''; column.textContent = 'Conversation stays visible'; document.body.append(column); }
        if (column) { column.hidden = !state.open; column.style.cssText = `position:fixed;${state.bounds ? `left:${state.bounds.left}px;top:${state.bounds.top}px;height:${state.bounds.height}px` : `top:${32 + (state.libraryDock === 'top' && state.assets.open ? state.assetsTop : 0)}px;bottom:0;${state.side}:0`};width:${width()}px;background:#1c2024;color:#ddd;z-index:40;padding:20px;box-sizing:border-box`; }
        for (const listener of listeners) listener(snapshot());
      };
      window.bobbyfilmHost = { version: 1, name: 'Test', panel: {
        label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; }, get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; },
        setOpen: open => { state.open = open; place(); }, setAssetsOpen: open => { state.assets = { ...state.assets, open }; place(); },
        setBounds: bounds => { state.bounds=bounds;place(); }, setAssetsTop: height => { state.assetsTop = height; place(); },
        setWidth: width => { state.preferredWidth = width; place(); }, setPlacement: next => { Object.assign(state,next); place(); },
        onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      } };
      if (launcher) {
        window.testOpenedUrls = [];
        window.bobbyfilmHost.conversations = {
          get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
          open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
        };
        window.bobbyfilmHost.browser = {
          address: (text) => text === 'example.test' ? 'https://example.test/' : null,
          open: async (url) => { window.testOpenedUrls.push(url); return 'web-tab'; },
        };
      }
      addEventListener('DOMContentLoaded', place); addEventListener('resize', place);
    }, false);
    page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') console.error(msg.text().slice(0, 560)); });
    page.on('response', (res) => { const pathname=new URL(res.url()).pathname; if (pathname.startsWith('/api/projects/')) console.error(res.status(), pathname); });
    page.on('pageerror', (error) => console.error(error.message));
    await page.goto(editor.origin + '/projects/' + project.id + '?key=' + editor.key);
    page.setDefaultTimeout(12000);
    await showWorkbench(page, 'cut');
    const pluginResult = await fetch(editor.origin + '/api/plugins', { headers: { 'x-editor-key': editor.key } });
    const cut = (await pluginResult.json()).plugins.find((plugin) => plugin.id === 'cut');
    assert.ok(cut?.on && cut.element, 'Cut must be enabled and have a workbench');
    const timeline = page.locator('[data-timeline-scope="main"]');
    await timeline.locator('[data-block-id]').first().click({ timeout: 12000 }).catch(async (error) => { console.error(await page.evaluate(() => Array.from(document.querySelectorAll('*')).filter(e => e.tagName.includes('-') || e.shadowRoot).slice(0, 25).map(e => [e.tagName, e.getAttribute('project-id'), e.shadowRoot?.innerHTML.slice(-600), e.innerHTML.slice(-600)]))); throw error; });
    const words = [
      { text: 'very', start: 0.1, end: 0.4 },
      { text: 'very', start: 0.4, end: 0.7 },
      { text: 'soft', start: 2, end: 3 },
      { text: 'leather', start: 5, end: 5.5 },
    ];
    await timeline.locator('input[type=file][accept=".json,application/json"]').setInputFiles({
      name: 'words.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ words })),
    });
    const review = timeline.getByLabel('Speech cuts', { exact: true });
    const rows = review.getByRole('checkbox');
    await rows.nth(2).waitFor();
    assert.equal(await rows.count(), 3);
    const apply = review.getByRole('button', { name: 'Cut selected ranges' });
    assert.equal(await apply.isDisabled(), true);
    await review.getByRole('button', { name: 'Preview' }).nth(1).click();
    await timeline.locator('[data-timeline-range]').waitFor({ state: 'visible' });
    await rows.nth(0).check();
    await rows.nth(2).check();
    await apply.click();
    const edited = await waitClips(3);
    assert.ok(edited[1].time[0] < 2 && edited[1].time[1] > 2, 'unselected pause remains in the film');
    await timeline.locator('[data-block-id]').first().click();
    await page.keyboard.press('Control+z');
    const restored = await waitClips(1);
    assert.deepEqual(restored[0].time, [0, 8]);
  } finally {
    await browser?.close();
    await editor?.close();
    for (const [index, key] of keys.entries()) {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
