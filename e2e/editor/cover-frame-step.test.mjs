/** Real-browser check that cover frame stepping uses the project's real frame rate (P1-1). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { showWorkbench } from '../../packages/bobbyfilm/editor/show-workbench.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;
const ffmpeg = process.env.BOBBYFILM_TEST_FFMPEG ?? 'ffmpeg';

test(
  '25 fps cover Next frame steps 0 → 40 → 80 → 120 ms and produces four distinct frames',
  { timeout: 180_000, skip: (() => { try { execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' }); return false; } catch { return 'ffmpeg is needed'; } })() },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-cover-frame-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    let editor, browser;
    try {
      for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      const root = join(process.env.BOBBYFILM_LIBRARY, '25fps cover');
      await mkdir(root, { recursive: true });
      execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=1',
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'bars.mp4')]);
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
        stage: { w: 320, h: 180 },
        tracks: [{ clips: [{ id: 'c1', src: 'bars.mp4', time: [0, 1] }] }],
      }));
      const project = await openProject(root);
      editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      });
      await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
      await showWorkbench(page, 'cut');

      await page.locator('[data-cover-tile]').first().click();
      await page.locator('[data-cover-design][data-cover-ready]').waitFor();
      await page.locator('[data-cover-shell]').waitFor({ state: 'detached' });
      const at = page.locator('[data-cover-at]');
      const next = page.getByRole('button', { name: 'Next frame', exact: true });
      const coverDir = join(root, 'covers');
      const listFrames = async () => {
        const frames = [];
        const walk = async (dir) => {
          for (const entry of await readdir(dir, { withFileTypes: true })) {
            const p = join(dir, entry.name);
            if (entry.isDirectory()) await walk(p);
            else if (/^frame-\d+\.jpg$/.test(entry.name)) frames.push(p);
          }
        };
        await walk(coverDir).catch(() => {});
        return frames;
      };
      const waitFrame = async (ms) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          const frames = await listFrames();
          if (frames.some((p) => p.endsWith(`frame-${ms}.jpg`))) return frames;
          await new Promise((r) => setTimeout(r, 200));
        }
        assert.fail(`frame-${ms}.jpg was not produced`);
      };
      await waitFrame(0);
      const times = [(await at.innerText()).trim()];
      for (let i = 0; i < 3; i++) {
        await next.click();
        const ms = (i + 1) * 40;
        const want = `0:00.${String(ms / 10).padStart(2, '0')}`;
        await page.waitForFunction((text) => Array.from(document.querySelectorAll('[data-cover-at]')).some((el) => el.textContent?.includes(text)), want);
        await waitFrame(ms);
        times.push((await at.innerText()).trim());
      }
      assert.deepEqual(times.map((s) => s.split(' ')[0]), ['0:00.00', '0:00.04', '0:00.08', '0:00.12'], 'time follows 25 fps grid');
      const frames = await listFrames();
      const names4 = ['frame-0.jpg', 'frame-40.jpg', 'frame-80.jpg', 'frame-120.jpg'];
      const found = names4.map((name) => frames.find((p) => p.endsWith(name)));
      assert.ok(found.every(Boolean), `expected ${names4.join(', ')}, got ${frames.map((p) => p.split(/[\\/]/).pop()).join(', ')}`);
      const digests = [];
      for (const p of found) digests.push(createHash('sha256').update(await readFile(p)).digest('hex'));
      assert.equal(new Set(digests).size, 4, 'each 25 fps frame step must produce a distinct picture');
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-1-cover-25fps.png'), fullPage: false });
      assert.deepEqual(errors, []);
    } finally {
      if (browser) await browser.close();
      if (editor) await editor.close?.();
      for (const name of names) delete process.env[`BOBBYFILM_${name}`];
      for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
      await rm(scratch, { recursive: true, force: true });
    }
  },
);
