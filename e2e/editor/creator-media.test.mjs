import { test } from 'node:test';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

test(
  'author shares a test video only on submit, reviewer approves, reader comments, author plays then withdraws it',
  { timeout: 120000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'bf-creator-media-'));
    const previous = { ...process.env };
    for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'])
      process.env['BOBBYFILM_' + key] = join(root, key);
    process.env.BOBBYFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
    process.env.BOBBYFILM_NO_UPDATE_CHECK = '1';
    const { serveCreators, editorRequest } = await import('../../packages/bobbyfilm/editor/server/creator-hub.mjs');
    const members = ['author', 'reader', 'admin'].map((id) => ({ id, key: randomUUID(), moderator: id === 'admin' }));
    const server = serveCreators(join(root, 'directory'), members);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    process.env.BOBBYFILM_CREATORS_URL = url;
    process.env.BOBBYFILM_CREATOR_KEY = members[0].key;
    const act = (n, body = {}) => editorRequest(body, { BOBBYFILM_CREATORS_URL: url, BOBBYFILM_CREATOR_KEY: members[n].key });
    let editor, browser;
    t.after(async () => {
      await browser?.close();
      await editor?.close();
      server.closeAllConnections();
      server.close();
      for (const key of Object.keys(process.env).filter((k) => k.startsWith('BOBBYFILM_'))) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });
    const clip = join(root, 'local-test.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=320x180:rate=24:duration=3',
        '-c:v',
        'libx264',
        '-an',
        '-pix_fmt',
        'yuv420p',
        clip,
      ],
      { windowsHide: true }
    );
    const { filmHtml } = await import('../../plugins/film/lib/film-doc.mjs');
    const { openProject } = await import('../../packages/bobbyfilm/editor/server/projects.mjs');
    const { startEditor } = await import('../../packages/bobbyfilm/editor/server/server.mjs');
    const folder = join(root, 'LIBRARY', 'Review');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
    const project = await openProject(folder);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, executablePath: process.env.BOBBYFILM_TEST_CHROME || undefined });
    const page = await browser.newPage({ viewport: { width: 1350, height: 860 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) =>
      /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(new URL(route.request().url()).origin) ? route.continue() : route.abort()
    );
    await page.addInitScript(() => {
      localStorage.setItem('bobbyfilm.language', 'zh-CN');
      window.bobbyfilmHost = {
        version: 1,
        name: 'Test',
        onCommand(fn) {
          window.testCommand = fn;
        },
      };
    });
    page.setDefaultTimeout(12000);
    const capture = async (name) => {
      const out = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;
      if (out) {
        await mkdir(out, { recursive: true });
        await page.screenshot({ path: join(out, name + '.png') });
      }
    };
    try {
      await page.goto(editor.origin + '/projects/' + project.id + '?key=' + editor.key);
      await page.waitForFunction(() => typeof window.testCommand === 'function');
      await page.evaluate(() => window.testCommand({ type: 'show-examples', open: { kind: 'community', tab: 'featured' } }));
      const dir = page.locator('[data-creator-directory]');
      const modal = page.locator('[data-creator-dialog]');
      await dir.getByText('投稿', { exact: true }).click();
      await modal.locator('input[name="name"]').fill('本机测试作者');
      await modal.getByText('保存', { exact: true }).click();
      await modal.locator('input[name="title"]').fill('三秒测试短片');
      await modal.locator('input[type=file]').setInputFiles(clip);
      assert.equal((await act(2)).posts.length, 0);
      await modal.getByRole('button', { name: '投稿至 BobbyFilm' }).click();
      const work = dir.locator('article').filter({ hasText: '三秒测试短片' });
      await work.getByText(/待审核/).waitFor();
      await dir.locator('[data-creator-status="pending"]').waitFor();
      await act(1, { op: 'profile', name: '观众' });
      assert.equal((await act(1)).posts.length, 0);
      const [{ id }] = (await act(2)).posts;
      await act(2, { op: 'approve', id });
      await act(1, { op: 'comment', id, text: '看到了' });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await dir.locator('button[aria-label="通知"]').getByText('2', { exact: true }).waitFor();
      await dir.locator('[data-creator-status="published"]').waitFor();
      assert.equal(await dir.getByText(/等待审核/).count(), 0);
      await work.getByText('三秒测试短片', { exact: true }).click();
      await modal.getByText(/看到了/).waitFor();
      const video = modal.locator('video');
      await video.evaluate((v) => {
        v.muted = true;
        return v.play();
      });
      await page.waitForFunction(() => document.querySelector('[data-creator-dialog] video')?.currentTime > 0.25);
      await capture('04-creator-film');
      page.once('dialog', (d) => d.accept());
      await modal.getByText('移除', { exact: true }).click();
      await work.waitFor({ state: 'detached' });
      assert.equal(await dir.locator('[data-creator-status]').count(), 0);
      assert.equal((await act(1)).posts.length, 0);
      await act(1, { op: 'submit', title: '读者投稿', kind: 'film', url: 'https://example.org/show' });
      const newPost = (await act(2)).posts[0];
      await act(2, { op: 'approve', id: newPost.id });
      await act(2, { op: 'feature', id: newPost.id, on: true });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await dir.locator('[data-creator-new="1"]').click();
      await dir.locator('article').getByText('读者投稿', { exact: true }).waitFor();
      await dir.getByText('每日精选', { exact: true }).click();
      await dir.locator('article').getByText('读者投稿', { exact: true }).waitFor();
      const synced = dir.locator('[data-creator-synced]');
      const lastSync = await synced.getAttribute('datetime');
      assert.ok(lastSync);
      await page.route('**/api/creator-hub', (route) => route.abort());
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await dir.getByText(/创作者服务未连接/).waitFor();
      assert.equal(await synced.getAttribute('datetime'), lastSync);
      await dir.locator('[data-creator-switch="local"]').click();
      await dir.getByText('本地收录', { exact: true }).click();
      await modal.locator('input[name="name"]').fill('隔离的本机资料');
      await modal.getByText('保存', { exact: true }).click();
      await modal.locator('input[name="title"]').fill('这条只保存在本机');
      await modal.locator('input[type=file]').setInputFiles(clip);
      await modal.getByRole('button', { name: '保存到本地资源库' }).click();
      await dir.locator('article').getByText('这条只保存在本机', { exact: true }).click();
      await modal.locator('video').evaluate((v) => {
        v.muted = true;
        return v.play();
      });
      await page.waitForFunction(() => document.querySelector('[data-creator-dialog] video')?.currentTime > 0.25);
      await page.keyboard.press('Escape');
      await page.unroute('**/api/creator-hub');
      await dir.locator('[data-creator-switch="remote"]').click();
      await dir.getByText('本机测试作者', { exact: true }).waitFor();
      assert.deepEqual(
        (await act(2)).posts.map((p) => p.title),
        ['读者投稿']
      );
      assert.equal((await act(0)).me.name, '本机测试作者');
      assert.deepEqual(errors, []);
    } catch (error) {
      await capture('creator-failure').catch(() => {});
      console.error(errors.slice(0, 3), (await page.locator('body').innerText()).slice(-420));
      throw error;
    }
  }
);
