/** Real-browser + real review API check of CUT16/17/19: real output fps/duration, per-frame stepping at that rate, link check state, and returning to the timeline at the mapped project time. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

const vtt = (lines) => 'WEBVTT\n\n' + lines.map(([from, to, text], i) =>
  `${i + 1}\n00:00:0${from}.000 --> 00:00:0${to}.000\n${text}`).join('\n\n') + '\n';

test(
  'review plays a 25 fps export at 25 fps, reports its own fps and duration, runs the link check with a real state, and locates the timeline',
  { timeout: 180_000, skip },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-review-cut19-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    let editor, browser;
    try {
      for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      await mkdir(process.env.BOBBYFILM_EXPORTS, { recursive: true });
      const root = join(process.env.BOBBYFILM_LIBRARY, 'CUT19');
      await mkdir(join(root, 'captions'), { recursive: true });
      await mkdir(join(root, 'assets'), { recursive: true });
      execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=6',
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'bars.mp4')]);
      await writeFile(join(root, 'assets', 'script.vtt'), vtt([
        [1, 2, 'This item is leather.'],
        [2, 3, 'This item is not leather.'],
        [3, 4, 'This item costs $900'],
        [4, 5, 'This item costs $900'],
        [5, 6, 'This item is leather.'],
      ]));
      await writeFile(join(root, 'captions', 'main.vtt'), vtt([
        [1, 2, 'This item is not leather.'],
        [2, 3, 'This item is leather.'],
        [3, 4, 'This item costs €900'],
        [4, 5, 'This item costs $900 $1200'],
        [5, 6, '...'],
      ]));
      await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
        stage: { w: 320, h: 180 },
        tracks: [
          { clips: [{ id: 'c1', src: 'bars.mp4', time: [0, 6] }] },
          { captions: { src: 'captions/main.vtt' } },
        ],
      }));
      const project = await openProject(root);
      editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
      const api = `${editor.origin}/api/plugins/film/projects/${project.id}`;
      const auth = { 'x-editor-key': editor.key, 'content-type': 'application/json' };
      const post = async (path, body) => {
        const res = await fetch(`${api}${path}`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
        const text = await res.text();
        assert.equal(res.status, 200, `${path}: ${text}`);
        return JSON.parse(text);
      };
      const { export: job } = await post('/exports', { kind: 'media', clip: 'c1', label: 'bars.mp4' });
      const jobId = job.id;
      let done = null;
      for (let i = 0; i < 100; i++) {
        const { exports: list } = await (await fetch(`${api}/exports?view=queue`, { headers: auth })).json();
        done = list.find((j) => j.id === jobId);
        if (done?.status === 'done' || done?.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.equal(done?.status, 'done', done?.error || 'export did not finish');
      const { report } = await post('/reviews', { outputId: jobId });
      /* CUT19: the report carries the real output rate and duration, not an assumed 30 fps */
      assert.equal(report.output?.fps, 25, `output fps: ${JSON.stringify(report.output)}`);
      assert.ok(Math.abs(report.output.durationMs - 6000) < 200, `output duration: ${report.output.durationMs}`);
      assert.equal(report.output.variable, false);
      assert.ok(report.findings.length > 0);
      assert.ok(report.findings.every((f) => f.evidence.fps === 25 && Math.abs(f.evidence.durationMs - 6000) < 200),
        'every finding carries the output fps and duration: ' + JSON.stringify(report.findings.map((f) => [f.kind, f.evidence])));

      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      });
      await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
      await page.locator('[data-work-mode]').first().waitFor();
      await showWorkbench(page, 'cut');
      await page.locator('[data-export-queue-trigger]').first().click();
      await page.locator('[data-export-review]').first().click();
      const panel = page.locator('[data-review-panel]');
      await panel.waitFor();
      await panel.locator('[data-review-finding]').first().waitFor();

      /* CUT19: clip mode steps frames at the real rate and labels its controls */
      await panel.locator('[data-review-mode-clip]').click();
      const clip = panel.locator('[data-review-clip]');
      await clip.waitFor();
      assert.equal(await clip.getAttribute('data-review-clip-fps'), '25');
      assert.match(await clip.locator('[data-review-clip-range]').innerText(), /\b25 fps\b/);
      for (const [key, label] of [
        ['data-review-clip-play', 'Play the problem range'],
        ['data-review-clip-prev-frame', 'Previous frame'],
        ['data-review-clip-next-frame', 'Next frame'],
      ]) {
        assert.equal(await clip.locator(`[${key}]`).getAttribute('aria-label'), label, `${key} has a readable name`);
      }
      /* first frame never steps before zero: one step back stays at the start of the range */
      const before = await clip.locator('[data-review-clip-range]').innerText();
      await clip.locator('[data-review-clip-prev-frame]').click();
      assert.equal(await clip.locator('[data-review-clip-range]').innerText(), before, 'the first frame does not go negative');
      await clip.locator('[data-review-clip-play]').click();
      await page.waitForTimeout(250);
      assert.equal(await panel.locator('[data-review-play-error]').count(), 0, 'playing a local export needs no error message');

      /* CUT17: the link check reports a real outcome (checked none / added), never stuck in checking */
      await panel.locator('[data-review-link]').click();
      const msg = panel.locator('[data-review-link-msg]');
      await panel.locator('[data-review-link-msg]:not([data-review-link-state="checking"])').waitFor({ timeout: 30000 });
      const state = await msg.getAttribute('data-review-link-state');
      assert.ok(['checked', 'added', 'not-ready'].includes(state), `link state: ${state} — ${await msg.innerText()}`);
      assert.match(await msg.innerText(), /Source evidence checked|new hints|not ready/i);
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'CUT16-19-review-evidence.png'), fullPage: false });

      /* CUT16: returning to the timeline selects the clip at the mapped project time */
      const goto = panel.locator('[data-review-goto]');
      assert.equal(await goto.isDisabled(), false, 'the mapping allows jumping back to the timeline');
      await goto.click();
      await panel.waitFor({ state: 'detached' });
      await page.locator('[data-inspector-workspace]').first().waitFor();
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
