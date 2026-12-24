/** Real-browser + real review API check of bidirectional caption checks (P1-4 / CUT18). */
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
  'review detects added negation, currency change, extra price and missing words in the real UI',
  { timeout: 180_000, skip },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'bf-review-cut18-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
    let editor, browser;
    try {
      for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
      await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
      await mkdir(process.env.BOBBYFILM_EXPORTS, { recursive: true });
      const root = join(process.env.BOBBYFILM_LIBRARY, 'CUT18');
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
      /* A real source-clip export registered in this project, fast (ffmpeg only, no browser render). */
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
      const kinds = report.findings.map((f) => f.kind);
      assert.ok(kinds.includes('caption-qualifier'), `added/dropped negation must be found: ${kinds.join(', ')}`);
      assert.ok(report.findings.some((f) => f.kind === 'caption-qualifier' && f.evidence.detail.includes('否定含义反转')),
        'both directions of negation must be called out as a reversal');
      assert.ok(kinds.includes('caption-currency'), `currency change and extra price must be found: ${kinds.join(', ')}`);
      assert.ok(kinds.includes('caption-number'), `extra price number must be found: ${kinds.join(', ')}`);
      assert.ok(kinds.includes('caption-missing-word'), `missing words must still be found: ${kinds.join(', ')}`);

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
      await page.locator('[data-review-panel]').waitFor();
      const panel = page.locator('[data-review-panel]');
      await panel.locator('[data-review-filter="caption"]').click();
      const seen = new Map();
      const total = Number((await panel.locator('[data-review-position]').innerText()).split('/')[1].trim());
      for (let i = 0; i < total; i += 1) {
        const card = panel.locator('[data-review-finding]');
        const kind = await card.getAttribute('data-kind');
        seen.set(kind, (seen.get(kind) ?? 0) + 1);
        if (kind === 'caption-currency') {
          assert.match(await card.innerText(), /Currency or price differs|1200/);
        }
        if (kind === 'caption-qualifier') {
          assert.match(await card.innerText(), /1200|否定含义反转|not/);
        }
        if (i + 1 < total) await panel.locator('[data-review-next]').click();
      }
      for (const kind of ['caption-qualifier', 'caption-currency', 'caption-number', 'caption-missing-word']) {
        assert.ok(seen.has(kind), `the review panel shows ${kind}: ${[...seen.keys()].join(', ')}`);
      }
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-4-review-cut18.png'), fullPage: false });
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
