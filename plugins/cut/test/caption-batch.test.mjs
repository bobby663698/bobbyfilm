import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@bobbyfilm/film';
import { readVtt } from 'bobbyfilm/kernel/webvtt';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

const vttText = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n买苹果手机\n\n00:00:02.000 --> 00:00:04.000\n售价 $ 元\n';

test('字幕批量工具：行页可展开，批量改词只改字幕文字，数字完整性报可疑行', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-caption-batch-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Caption batch');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'captions.vtt'), vttText);
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [], captions: { src: 'captions.vtt', kind: 'captions' } },
    ] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('bobbyfilm.language', 'en');
      localStorage.setItem('bobbyfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 440 } } } } }));
    });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    const cue = page.locator('[data-block-id^="cue:captions.vtt#"]').first();
    await cue.waitFor();

    /* 点字幕块打开 CaptionInspector，切到行(Captions)页 */
    await cue.click();
    const tab = page.getByRole('tab', { name: 'Captions', exact: true });
    await tab.waitFor({ state: 'visible' });
    await tab.click();

    const tools = page.locator('[data-caption-batch]');
    await tools.waitFor({ state: 'visible' });
    await page.locator('[data-caption-batch-toggle]').click();
    await page.locator('[data-caption-batch-find]').waitFor({ state: 'visible' });

    /* 批量改词：先预览逐行前后对照，再确认写入 */
    await page.locator('[data-caption-batch-find]').fill('苹果');
    await page.locator('[data-caption-batch-repl]').fill('华为');
    await page.locator('[data-caption-batch-replace]').click();
    const preview = page.locator('[data-caption-batch-preview]');
    await preview.waitFor({ state: 'visible' });
    assert.match(await preview.innerText(), /买苹果手机/);
    assert.match(await preview.innerText(), /买华为手机/);
    assert.match(await page.locator('[data-caption-batch-apply]').innerText(), /1/);
    await page.locator('[data-caption-batch-apply]').click();
    const done = await page.locator('[data-caption-batch-done]').innerText();
    assert.match(done, /1/);
    /* 写盘是异步的：等到文件里出现新词再断言 */
    let vtt = readVtt(await readFile(join(root, 'captions.vtt'), 'utf8'));
    for (let i = 0; i < 100 && !vtt.cues.some((c) => c.text.includes('华为')); i += 1) {
      await page.waitForTimeout(100);
      vtt = readVtt(await readFile(join(root, 'captions.vtt'), 'utf8'));
    }
    assert.ok(vtt.cues.some((c) => c.text.includes('华为')), '字幕文件里出现新词');
    assert.ok(!vtt.cues.some((c) => c.text.includes('苹果')), '旧词已不在');

    /* 数字完整性：第二行 "$ 元" 报货币符号缺金额 */
    await page.locator('[data-caption-batch-check]').click();
    const issues = page.locator('[data-caption-batch-issues] li');
    assert.ok(await issues.count() >= 1, '报出数字问题');
    assert.match(await issues.first().innerText(), /currency|money|金额|货币/i);

    assert.equal(errors.length, 0, `页面不应有运行时错误: ${errors.join(' | ')}`);
  } finally {
    if (browser) await browser.close();
    if (editor) await editor.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
    await rm(scratch, { recursive: true, force: true });
  }
});
