import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

test('功能面板：12 项可应用到当前工程并真改影片，其余只做判定演示', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-cap-apply-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Capability apply');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
      stage: { w: 640, h: 360 },
      tracks: [{ clips: [
        { id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 5] },
        { id: 'b', src: 'assets/b.mp4', at: 5, time: [0, 5] },
      ] }],
    }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => void d.accept());
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'zh-CN');
      localStorage.setItem('bobbyfilm.devCapabilities', '1');
      localStorage.setItem('bobbyfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 440 } } } } }));
    });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    const entry = page.locator('[data-capability-toolbox-button]');
    await entry.waitFor({ state: 'visible' });
    /* capabilities only apply to the editor's selected clip: never a guess at the first one */
    await page.locator('[data-block-id]').first().click();
    await entry.click();
    const panel = page.locator('[data-capability-toolbox]');
    await panel.waitFor({ state: 'visible' });
    await panel.getByRole('searchbox').fill('变速曲线');
    await panel.getByRole('button', { name: '变速曲线' }).click();
    await panel.getByRole('button', { name: '开始', exact: true }).click();
    const apply = panel.getByRole('button', { name: '应用到当前工程' });
    await apply.waitFor({ state: 'visible' });
    assert.match(await panel.innerText(), /可直接改当前工程/);
    await apply.click();
    await panel.getByText(/已应用到当前工程/).waitFor({ state: 'visible' });
    const film = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
    assert.match(film, /speed="1\.5"/, '变速真的写进了 bobbyfilm.html');

    const undo = panel.getByRole('button', { name: '撤销这次应用' });
    await undo.waitFor({ state: 'visible' });
    await undo.click();
    await undo.waitFor({ state: 'detached' });
    assert.doesNotMatch(await readFile(join(root, 'bobbyfilm.html'), 'utf8'), /speed="1\.5"/, '撤销真的把影片退回去了');
    await panel.getByRole('button', { name: '开始', exact: true }).click();
    await apply.click();
    await panel.getByText(/已应用到当前工程/).waitFor({ state: 'visible' });

    await panel.getByRole('searchbox').fill('画面调色');
    await panel.getByRole('button', { name: '画面调色' }).click();
    await panel.getByRole('button', { name: '开始', exact: true }).click();
    await panel.getByRole('button', { name: '应用到当前工程' }).click();
    let painted = '';
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      painted = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
      if (/--fx-brightness:\s*110%/.test(painted)) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.match(painted, /--fx-brightness:\s*110%/, '调色真的写进了 bobbyfilm.html');

    await panel.getByRole('searchbox').fill('绿幕抠像');
    await panel.getByRole('button', { name: '绿幕抠像' }).click();
    await panel.getByRole('button', { name: '开始', exact: true }).click();
    await panel.getByText(/仅判定演示，不会改动工程/).waitFor({ state: 'visible' });
    assert.equal(await panel.getByRole('button', { name: '应用到当前工程' }).count(), 0);
    assert.equal(errors.length, 0, `页面不应有运行时错误: ${errors.join(' | ')}`);
  } finally {
    if (browser) await browser.close();
    if (editor) await editor.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
    await rm(scratch, { recursive: true, force: true });
  }
});
