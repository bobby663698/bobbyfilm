import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

test('功能面板：播放器条有带文字入口，五语显示功能名，搜索后能运行看到结果', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-capability-panel-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Capability panel');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [] }] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      localStorage.setItem('bobbyfilm.devCapabilities', '1');
      localStorage.setItem('bobbyfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 440 } } } } }));
    });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    const entry = page.locator('[data-capability-toolbox-button]');
    await entry.waitFor({ state: 'visible' });
    assert.match(await entry.innerText(), /Capabilities/, '入口带人能看懂的文字标签');
    await entry.click();

    const panel = page.locator('[data-capability-toolbox]');
    await panel.waitFor({ state: 'visible' });
    assert.match(await panel.innerText(), /78/, '列出 78 项能力');
    assert.match(await panel.innerText(), /Music ducking/, '英文界面显示英文功能名');
    await panel.getByRole('searchbox').fill('Music ducking');
    await panel.getByRole('button', { name: 'Music ducking' }).click();
    await panel.getByRole('button', { name: 'Run', exact: true }).click();
    const result = panel.locator('pre, ul').last();
    await result.waitFor({ state: 'visible' });
    assert.ok(!(await panel.innerText()).includes('plugin.cut.capability'), '面板里没有未翻译的原始 key');

    /* 切中文后功能名和按钮文案都跟着变 */
    await page.evaluate(() => localStorage.setItem('bobbyfilm.language', 'zh-CN'));
    await page.reload();
    await entry.waitFor({ state: 'visible' });
    assert.match(await entry.innerText(), /功能面板/);
    await entry.click();
    await panel.waitFor({ state: 'visible' });
    assert.match(await panel.innerText(), /音乐闪避/);
    assert.ok(!(await panel.innerText()).includes('plugin.cut.capability'), '中文界面也没有原始 key');

    assert.equal(errors.length, 0, `页面不应有运行时错误: ${errors.join(' | ')}`);
  } finally {
    if (browser) await browser.close();
    if (editor) await editor.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
    await rm(scratch, { recursive: true, force: true });
  }
});
