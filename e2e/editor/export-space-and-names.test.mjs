/** Real-browser check of export estimate vs disk space and source clip naming (P1-3). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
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
const ffmpeg = process.env.BOBBYFILM_TEST_FFMPEG ?? 'ffmpeg';
const skip = (() => { try { execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' }); return false; } catch { return 'ffmpeg is needed'; } })();

/** Parse the two ends of an `About 1.2 MB–3.4 MB` estimate into bytes. */
function rangeOf(text) {
  const m = /About\s+([\d.]+)\s*(KB|MB|GB)\s*[–-]\s*([\d.]+)\s*(KB|MB|GB)/i.exec(text);
  assert.ok(m, `estimate range shown: ${text}`);
  const unit = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
  return [Number(m[1]) * unit[m[2].toUpperCase()], Number(m[3]) * unit[m[4].toUpperCase()]];
}

test(
  'export estimate is separate from disk free space, and source clip exports have no doubled extension',
  { timeout: 180_000, skip },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-export-p13-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    let editor, browser;
    try {
      for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      await mkdir(process.env.BOBBYFILM_EXPORTS, { recursive: true });
      const root = join(process.env.BOBBYFILM_LIBRARY, 'P1-3');
      await mkdir(root, { recursive: true });
      execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25:duration=2',
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'bars.mp4')]);
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
        stage: { w: 1920, h: 1080 },
        tracks: [{ clips: [
          { id: 'a', src: 'bars.mp4', time: [0, 0.48] },
          { id: 'b', src: 'bars.mp4', time: [0.48, 1] },
        ] }],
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
      /* Report a known free space so the UI's space line can be checked exactly. */
      let freeBytes = 200 * 1024 ** 3;
      await page.route('**/api/plugins/film/projects/*/exports?view=space*', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ freeBytes, lowAPFS: false }) });
      });
      const openCut = async () => {
        await page.locator('[data-work-mode]').first().waitFor();
        await showWorkbench(page, 'cut');
      };
      await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
      await openCut();
      await page.getByRole('button', { name: 'Export', exact: true }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Export' });
      await dialog.waitFor();

      const free = dialog.locator('[data-export-disk-free]');
      await free.waitFor();
      assert.match(await free.innerText(), /200(\.00)? GB/, 'available space is shown separately from the estimate');
      const estimate = page.locator('[data-export-backdrop]').getByText(/^about /i).first();
      const [low, high] = rangeOf(await estimate.innerText());
      assert.equal(await dialog.locator('[data-export-space-warning]').count(), 0, 'no warning with ample space');
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-3-export-space.png'), fullPage: false });

      /* Low space: the warning appears beside, not instead of, the estimate and free amount. */
      freeBytes = 500 * 1024;
      await page.reload();
      await openCut();
      await page.getByRole('button', { name: 'Export', exact: true }).first().click();
      await dialog.waitFor();
      await dialog.locator('[data-export-space-warning]').waitFor();
      assert.match(await dialog.locator('[data-export-disk-free]').innerText(), /500(\.00)? KB/);
      assert.ok(rangeOf(await page.locator('[data-export-backdrop]').getByText(/^about /i).first().innerText())[0] > 0,
        'estimate is still shown when the warning is shown');

      /* The displayed estimate must really cover the file produced. */
      freeBytes = 200 * 1024 ** 3;
      await page.reload();
      await openCut();
      await page.getByRole('button', { name: 'Export', exact: true }).first().click();
      await dialog.waitFor();
      const estimateText = await page.locator('[data-export-backdrop]').getByText(/^about /i).first().innerText();
      const [low2, high2] = rangeOf(estimateText);
      await dialog.getByRole('button', { name: 'Export', exact: true }).last().click();
      await dialog.waitFor({ state: 'detached' });
      const exportsDir = process.env.BOBBYFILM_EXPORTS;
      let made = null;
      for (let i = 0; i < 200; i++) {
        const files = readdirSync(exportsDir).filter((f) => f.endsWith('.mp4') && !f.startsWith('.'));
        const complete = files.find((f) => statSync(join(exportsDir, f)).size > 0 && !readdirSync(exportsDir).some((p) => p.startsWith(`.${f.slice(0, -4)}.partial-`)));
        if (complete) { made = join(exportsDir, complete); break; }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(made, 'a video file was produced');
      const size = statSync(made).size;
      assert.ok(size >= low2 && size <= high2, `real export ${size} bytes inside estimate "${estimateText}" (${low2}–${high2})`);

      /* Source clips: select all, export, verify the actual names on disk. */
      await page.getByRole('button', { name: 'Export', exact: true }).first().click();
      await dialog.waitFor();
      await dialog.getByRole('button', { name: 'Source clips', exact: true }).click();
      await dialog.getByRole('checkbox', { name: 'Select all' }).check();
      await dialog.getByRole('button', { name: /Export 2 files/ }).click();
      await dialog.waitFor({ state: 'detached' });
      let namesOnDisk = [];
      for (let i = 0; i < 200; i++) {
        namesOnDisk = readdirSync(exportsDir).filter((f) => f.startsWith('bars ') && f.endsWith('.mp4') && !f.startsWith('.'));
        const partial = readdirSync(exportsDir).some((f) => f.startsWith('.bars'));
        if (namesOnDisk.length >= 2 && !partial) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.deepEqual(namesOnDisk.sort(), ['bars 0-0.48s.mp4', 'bars 0.48-1s.mp4'], 'source stem, in/out, no repeated extension');
      assert.ok(namesOnDisk.every((f) => statSync(join(exportsDir, f)).size > 0));
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-3-media-names.png'), fullPage: false });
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
