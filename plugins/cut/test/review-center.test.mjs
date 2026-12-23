import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

test('批量审片中心：导出托盘有入口，点开列出各版本、待改与历史对照，点行进入审片面板', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-review-center-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Review center');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('bobbyfilm.language', 'zh-CN');
      localStorage.setItem('bobbyfilm.timeline.snap', '0');
      localStorage.setItem('bobbyfilm.timeline.mainTrackMagnet', '1');
      localStorage.setItem('bobbyfilm.timeline.mainTrackLinkage', '1');
      localStorage.setItem('bobbyfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 400 } } } } }));
    });

    const hash = (c) => c.repeat(64);
    const finding = (id, status, from) => ({ findingId: id, status, rangeMs: [from, from + 1000], kind: 'dark', severity: 'risk', space: 'film', evidence: { detail: '测试问题', ms: from }, ruleVersion: '2', outputHash: hash('a') });
    const base = `/api/plugins/film/projects/${project.id}`;
    /* 一份当前报告 + 一份历史报告；两个导出任务，一个失败一个成功 */
    await page.route(`**${base}/reviews**`, async (route) => {
      await route.fulfill({ json: { reports: {
        'job-1': [
          { outputId: 'job-1', outputHash: hash('a'), ruleVersion: '2', createdAt: 3000, projectRev: null, checks: { watched: false, listened: false, evaluated: false, published: false }, findings: [finding('f1', 'to-fix', 2000), finding('f2', 'watched', 500)] },
          { outputId: 'job-1', outputHash: hash('b'), ruleVersion: '2', createdAt: 1000, projectRev: null, checks: { watched: false, listened: false, evaluated: false, published: false }, findings: [finding('o1', 'to-fix', 100)] },
        ],
        'job-2': [
          { outputId: 'job-2', outputHash: hash('c'), ruleVersion: '2', createdAt: 2000, projectRev: null, checks: { watched: false, listened: false, evaluated: false, published: false }, findings: [] },
        ],
      } } });
    });
    await page.route(`**${base}/exports**`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ json: { exports: [
        { id: 'job-1', project: project.id, name: '成片 A', label: '口播成片', status: 'done', outputs: [join(scratch, 'a.mp4')], at: 1, startedAt: 1, finishedAt: 2, progress: 1, framesDone: 1, framesTotal: 1, rate: 0, etaMs: null, encoder: null, kind: 'video', phase: null },
        { id: 'job-2', project: project.id, name: '成片 B', label: '失败导出', status: 'failed', error: '磁盘空间不足', outputs: [], at: 1, startedAt: 1, finishedAt: 2, progress: 0, framesDone: 0, framesTotal: 0, rate: 0, etaMs: null, encoder: null, kind: 'video', phase: null },
      ] } });
    });
    /* 审片面板打开时会调用的接口，给空结果让它能渲染 */
    await page.route(`**${base}/reviews/job-1/mapping**`, (route) => route.fulfill({ json: { canJump: false, reason: 'ok', exportType: 'video', offsetMs: null, reportRev: null, projectRev: null, reportFound: true } }));
    await page.route(`**${base}/reviews/job-1/frame**`, (route) => route.fulfill({ status: 404, body: '' }));

    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);

    /* 导出托盘出现：一个 done 一个 failed，托盘可见 */
    const trigger = page.locator('[data-export-queue-trigger]');
    await trigger.waitFor({ state: 'visible' });
    await trigger.click();
    const entry = page.locator('[data-export-review-center]');
    await entry.waitFor({ state: 'visible' });
    assert.match(await entry.getAttribute('title'), /批量审片中心/);

    await entry.click();
    const center = page.locator('[data-review-center]');
    await center.waitFor({ state: 'visible' });
    /* 汇总：当前版本 2（job-1 当前 + job-2），历史 1 */
    const summary = await page.locator('[data-review-center-summary]').innerText();
    assert.match(summary, /2/);
    /* 三行：job-1 当前、job-1 历史、job-2 */
    const rows = page.locator('[data-review-row]');
    assert.equal(await rows.count(), 3, '当前+历史+失败导出共三行');
    /* 历史行被标记 */
    assert.equal(await page.locator('[data-review-row][data-history="true"]').count(), 1, '一行旧版对照');
    /* 待改筛选：当前报告有 1 条 to-fix */
    await page.locator('[data-review-center-tab="tofix"]').click();
    assert.equal(await page.locator('[data-review-row]').count(), 1, '待改筛选只剩当前报告那条');
    /* 失败原因行：job-2 显示"导出失败" */
    await page.locator('[data-review-center-tab="failed"]').click();
    assert.equal(await page.locator('[data-review-row]').count(), 1);
    assert.match(await page.locator('[data-review-row]').first().innerText(), /导出失败/);

    /* 点开一行进入已有审片面板 */
    await page.locator('[data-review-center-tab="all"]').click();
    const openBtn = page.locator('[data-review-row]').filter({ hasText: '口播成片' }).locator('[data-review-center-open]').first();
    await openBtn.click();
    await page.locator('[data-review-panel]').waitFor({ state: 'visible' });
    assert.equal(errors.length, 0, `页面不应有运行时错误: ${errors.join(' | ')}`);
  } finally {
    if (browser) await browser.close();
    if (editor) await editor.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
    await rm(scratch, { recursive: true, force: true });
  }
});
