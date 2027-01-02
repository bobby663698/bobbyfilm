/** Public catalog → real Editor routes → rendered cards and alerts. No external requests or user projects. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';

test(
  'open Community receives a live film, shows cached cards on failure and catches a missed push after reconnect',
  { timeout: 90_000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'bf-community-watch-'));
    const before = { ...process.env };
    const streams = new Set();
    let revision = 1,
      stale = false,
      checks = 0,
      origin = '';
    const names = ['Dawn', 'Cobalt', 'Saffron'];
    const service = createServer(async (req, res) => {
      const path = new URL(req.url, origin).pathname;
      res.setHeader('access-control-allow-origin', '*');
      if (path === '/v1/community/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: hello\ndata: ' + JSON.stringify({ index: '"v' + revision + '"' }) + '\n\n');
        streams.add(res);
        res.once('close', () => streams.delete(res));
        return;
      }
      if (path === '/v1/community/index') {
        if (req.headers['cache-control'] === 'no-cache') checks++;
        if (stale) res.setHeader('x-openfilm-edge', 'stale');
        const examples = names.slice(0, revision).map((title, i) => ({
          title,
          name: title.toLowerCase(),
          owner: 'mira',
          via: 'openfilm',
          at: '2026-10-0' + (i + 1),
          duration: 3,
          hosted: { manifest: String(i + 1).repeat(64), remixable: false },
          playback: { master: origin + '/fixture.m3u8' },
        }));
        return res
          .writeHead(200, { 'content-type': 'application/json', etag: '"v' + revision + '"' })
          .end(JSON.stringify({ version: 1, skills: [], examples }));
      }
      if (path.endsWith('/poster'))
        return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(await readFile(join(root, 'cover.jpg')));
      if (path === '/fixture.m3u8' || path === '/fixture0.ts')
        return res
          .writeHead(200, {
            'content-type': path.endsWith('ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl',
          })
          .end(await readFile(join(root, path.slice(1))));
      res.writeHead(404, { 'content-type': 'application/json', 'x-bobbyfilm-community-access': 'read-only' }).end('{}');
    });
    let browser, editor;
    t.after(async () => {
      await browser?.close();
      await editor?.close();
      service.closeAllConnections();
      service.close();
      for (const k of Object.keys(process.env).filter((name) => name.startsWith('BOBBYFILM_'))) {
        if (before[k] === undefined) delete process.env[k];
        else process.env[k] = before[k];
      }
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=320x180:rate=25:duration=3',
        '-frames:v',
        '1',
        'cover.jpg',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-f',
        'hls',
        '-hls_time',
        '3',
        'fixture.m3u8',
      ],
      { cwd: root, windowsHide: true }
    );
    await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + service.address().port;
    for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'LIBRARY_CACHE', 'TRASH_DIR']) {
      process.env['BOBBYFILM_' + name] = join(root, name);
    }
    process.env.BOBBYFILM_COMMUNITY_URL = origin;
    process.env.BOBBYFILM_API_URL = origin;
    process.env.BOBBYFILM_NO_UPDATE_CHECK = '1';
    delete process.env.BOBBYFILM_CREATORS_URL;
    delete process.env.BOBBYFILM_EXAMPLES_INDEX;
    const { filmHtml } = await import('../../plugins/film/lib/film-doc.mjs');
    const { openProject } = await import('../../packages/bobbyfilm/editor/server/projects.mjs');
    const { startEditor } = await import('../../packages/bobbyfilm/editor/server/server.mjs');
    const folder = join(root, 'LIBRARY', 'Community QA');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'bobbyfilm.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
    const project = await openProject(folder);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, executablePath: process.env.BOBBYFILM_TEST_CHROME || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) =>
      /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(new URL(route.request().url()).origin) ? route.continue() : route.abort()
    );
    await page.addInitScript(() => {
      localStorage.setItem('bobbyfilm.language', 'zh-CN');
      window.bobbyfilmHost = {
        version: 1,
        name: 'Test',
        onCommand(callback) {
          window.testCommand = callback;
        },
      };
    });
    page.setDefaultTimeout(12_000);
    const shot = async (label) => {
      const out = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;
      if (out) {
        await mkdir(out, { recursive: true });
        await page.screenshot({ path: join(out, label + '.png') });
      }
    };
    const refresh = page.locator('[data-community-refresh]');
    const stamp = () => page.locator('[data-community-success]').getAttribute('data-community-success');
    try {
      await page.goto(editor.origin + '/projects/' + project.id + '?key=' + editor.key);
      await page.waitForFunction(() => typeof window.testCommand === 'function');
      await page.evaluate(() => window.testCommand({ type: 'show-examples', open: { kind: 'community', tab: 'featured' } }));
      await page.locator('[data-community-state="ok"]').waitFor();
      const directory = page.locator('[data-creator-directory]');
      await directory.getByText('最新', { exact: true }).click();
      await directory.getByText('Dawn', { exact: true }).waitFor();
      assert.equal(await page.locator('[data-community-new]').count(), 0);
      assert.equal(streams.size, 1);
      revision = 2;
      for (const stream of streams) stream.write('event: index\ndata: ' + JSON.stringify({ tag: '"v2"' }) + '\n\n');
      await directory.getByText('Cobalt', { exact: true }).waitFor();
      await page.locator('[data-community-new="1"]').waitFor();
      const lastGood = await stamp();
      stale = true;
      await refresh.click();
      await page.locator('[data-community-state="offline"]').waitFor();
      assert.equal(await stamp(), lastGood);
      assert.equal(await directory.locator('article').count(), 2);
      await shot('cached');
      revision = 3;
      stale = false;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await directory.getByText('Saffron', { exact: true }).waitFor();
      await page.locator('[data-community-state="ok"]').waitFor();
      assert.equal(await directory.locator('article strong').first().innerText(), 'Saffron');
      assert.ok(Number(await stamp()) > Number(lastGood));
      await page.locator('[data-community-new="2"]').click();
      await shot('reconnected');
      await page.getByRole('menuitem', { name: /Saffron/ }).click();
      const player = page.locator('[data-film-page="mira.saffron"] [data-film-player] video');
      await player.waitFor();
      assert.equal(await page.locator('[data-film-start]').count(), 0);
      await player.evaluate((video) => {
        video.muted = true;
        return video.play();
      });
      await page.waitForFunction(() => document.querySelector('[data-film-player] video')?.currentTime > 0.25);
      await shot('preview');
      const bookmark = page.locator('[data-film-local-save]');
      await bookmark.click();
      await page.locator('[data-film-local-save="on"]').waitFor();
      const saved = await page.evaluate(async () => (await fetch('/api/creator-bookmarks')).json());
      assert.equal(saved['openfilm:film:mira.saffron'], '我的收藏');
      await bookmark.click();
      await page.locator('[data-film-local-save="off"]').waitFor();
      assert.ok(checks >= 4);
      assert.deepEqual(errors, []);
    } catch (error) {
      await shot('failure').catch(() => {});
      console.error(errors.slice(0, 3), (await page.locator('body').innerText()).slice(-450));
      throw error;
    }
  }
);
