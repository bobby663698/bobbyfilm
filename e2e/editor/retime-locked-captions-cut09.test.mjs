/**
 * CUT09 in a real browser: changing the whole film's speed with caption tracks.
 *
 *   · a locked caption track keeps its original times: the dialog warns before anything is written, the film gets
 *     faster and the locked WebVTT file is left alone;
 *   · an unlocked caption track's cues are retimed with the film;
 *   · a caption track that cannot be read stops the speed change with a reason, and nothing is changed.
 */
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
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';

const ffmpeg = process.env.BOBBYFILM_TEST_FFMPEG ?? 'ffmpeg';
const skip = (() => { try { execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' }); return false; } catch { return 'ffmpeg is needed'; } })();

const VTT = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nfirst line\n\n2\n00:00:03.000 --> 00:00:04.000\nsecond line\n';

/** milliseconds of the first `hh:mm:ss:ff` timecode in the dialog's length line (frames at the editor's 30 fps). */
function msOf(text) {
  const match = /(\d{2}):(\d{2}):(\d{2}):(\d{2})/.exec(text);
  assert.ok(match, `a timecode: ${text}`);
  const [, h, m, s, f] = match.map(Number);
  return ((h * 60 + m) * 60 + s) * 1000 + (f / 30) * 1000;
}

test(
  'changing film speed warns about a locked caption track, keeps its times, retimes an unlocked one, and stops when a caption file cannot be read',
  { timeout: 180_000, skip },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-retime-cut09-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    let editor, browser;
    try {
      for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      await mkdir(process.env.BOBBYFILM_EXPORTS, { recursive: true });

      const makeProject = async (folder, captionFile, locked) => {
        const root = join(process.env.BOBBYFILM_LIBRARY, folder);
        await mkdir(join(root, 'captions'), { recursive: true });
        execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=25:duration=2',
          '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'bars.mp4')]);
        if (captionFile !== 'captions/missing.vtt') await writeFile(join(root, captionFile), VTT);
        await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
          stage: { w: 320, h: 180 },
          tracks: [
            { clips: [{ id: 'c1', src: 'bars.mp4', time: [0, 6] }] },
            { ...(locked ? { locked: true } : {}), captions: { src: captionFile } },
          ],
        }));
        return openProject(root);
      };

      const locked = await makeProject('CUT09 locked', 'captions/main.vtt', true);
      const unread = await makeProject('CUT09 unread', 'captions/missing.vtt', false);
      const lockedBefore = await readFile(join(locked.path, 'captions/main.vtt'), 'utf8');
      const filmBefore = await readFile(join(locked.path, 'bobbyfilm.html'), 'utf8');
      const unreadFilmBefore = await readFile(join(unread.path, 'bobbyfilm.html'), 'utf8');

      editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      });

      const openCut = async (project) => {
        await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
        await page.locator('[data-work-mode]').first().waitFor();
        await showWorkbench(page, 'cut');
        await page.locator('[data-timeline]').first().waitFor().catch(() => {});
      };
      const dialog = page.locator('[data-retime-dialog]');
      /* ⌘R / Ctrl+R with nothing selected: the whole film's speed (the film's own shortcut) */
      const openDialog = async () => {
        await page.locator('body').click({ position: { x: 5, y: 5 } });
        await page.keyboard.press('Control+r');
        await dialog.waitFor();
      };

      /* 1. locked caption track: warned before anything is written, keeps its times */
      await openCut(locked);
      await openDialog();
      const warning = dialog.locator('[data-retime-locked-captions]');
      await warning.waitFor();
      assert.match(await warning.innerText(), /Locked caption tracks keep their original times/i);
      const before = msOf(await dialog.locator('[data-retime-length]').innerText());
      assert.ok(before >= 5900 && before <= 6100, `film starts at 6 s: ${before}`);

      await dialog.locator('[data-retime-preset="2"]').click();
      assert.match(await warning.innerText(), /2×/, 'the warning names the factor chosen');
      assert.match(await dialog.locator('[data-retime-length]').innerText(), /→/, 'the dialog shows the length it will have');
      await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });

      assert.equal(await readFile(join(locked.path, 'captions/main.vtt'), 'utf8'), lockedBefore, 'a locked caption track keeps its original times');
      const filmAfter = await readFile(join(locked.path, 'bobbyfilm.html'), 'utf8');
      assert.notEqual(filmAfter, filmBefore, 'the film itself was retimed');
      assert.match(filmAfter, /speed/, 'the clip carries its new speed');

      /* the film is now half as long, as the dialog said */
      await openDialog();
      const after = msOf(await dialog.locator('[data-retime-length]').innerText());
      assert.ok(Math.abs(after - before / 2) < 150, `film length halved: ${before} -> ${after}`);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });

      /* 2. an unlocked caption track is retimed with the film */
      const free = await makeProject('CUT09 free', 'captions/free.vtt', false);
      const freeBefore = await readFile(join(free.path, 'captions/free.vtt'), 'utf8');
      await openCut(free);
      await openDialog();
      assert.equal(await dialog.locator('[data-retime-locked-captions]').count(), 0, 'no locked-caption warning when the track is unlocked');
      await dialog.locator('[data-retime-preset="2"]').click();
      await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      const freeAfter = await readFile(join(free.path, 'captions/free.vtt'), 'utf8');
      assert.notEqual(freeAfter, freeBefore, 'an unlocked caption file is retimed');
      assert.match(freeAfter, /00:00:00\.500 --> 00:00:01\.000/, `cues scale with the film: ${freeAfter}`);
      assert.match(freeAfter, /00:00:01\.500 --> 00:00:02\.000/);

      /* 3. a caption track that cannot be read stops the speed change and says which file */
      await openCut(unread);
      await openDialog();
      await dialog.locator('[data-retime-preset="2"]').click();
      await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
      await page.waitForFunction(() => /Could not read the caption track/.test(document.querySelector('[data-retime-dialog]')?.textContent ?? ''));
      assert.match(await dialog.innerText(), /captions\/missing\.vtt/, 'the reason names the caption file');
      assert.equal(await dialog.count(), 1, 'the dialog stays open so the reason can be read');
      assert.equal(await readFile(join(unread.path, 'bobbyfilm.html'), 'utf8'), unreadFilmBefore, 'the film is unchanged');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });

      assert.deepEqual(errors, [], 'no page errors');
    } finally {
      await browser?.close().catch(() => {});
      await editor?.close?.().catch(() => {});
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  },
);
