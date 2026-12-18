import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

/* a 9:16 page of one red box at (100, 200), 400 × 300, as the film's single clip */
const PAGE = `<!doctype html><body style="margin:0;background:#222">
<div id="box" style="position:absolute;left:100px;top:200px;width:400px;height:300px;background:#e33"></div>
<script>window.film={duration:4,width:1080,height:1920,frame(){}}</script></body>`;

/**
 * Editor on a 9:16 project of one page clip, its red box selected; `run` gets its X field. A layer's place follows its
 * preview: the field's value is where the picture is drawn now.
 */
async function withPicture(name, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-number-fields-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`BOBBYFILM_${n}`, process.env[`BOBBYFILM_${n}`]]));
  for (const n of names) process.env[`BOBBYFILM_${n}`] = join(scratch, n.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, name);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), PAGE);
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [{ clips: [{ id: 'card', src: 'card.html', time: [0, 4] }] }] }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    const shownFilm = '[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])';
    const film = page.locator(shownFilm);
    await film.waitFor({ state: 'visible' });
    /* measured once the portrait frame fits its selection overlay (see layer-selection.test.mjs) */
    await page.waitForFunction((selector) => {
      const frame = document.querySelector(selector)?.getBoundingClientRect();
      const overlay = document.querySelector('[data-film-select]')?.getBoundingClientRect();
      return frame && overlay && frame.top >= 0 && Math.min(frame.width - overlay.width, frame.height - overlay.height) <= 2.5;
    }, shownFilm);
    const frame = await film.boundingBox();
    const scale = frame.width / 1080;
    /* a click on the red box on the picture selects its layer: the inspector shows its place */
    await page.mouse.move(frame.x + 300 * scale, frame.y + 350 * scale);
    await page.waitForTimeout(300);
    await page.mouse.click(frame.x + 300 * scale, frame.y + 350 * scale);
    const x = page.locator('[data-film-inspector] input[aria-label="X"]');
    await x.waitFor({ state: 'visible' });
    /** The box's left edge as the film has it: its place in the page, moved by the layer's offset. */
    const written = async () => {
      const { doc } = readFilmFile(await readFile(join(root, 'bobbyfilm.html'), 'utf8'));
      const moved = (doc.tracks[0]?.clips[0]?.overrides ?? []).find((o) => o.at === '#box');
      return 100 + (Array.isArray(moved?.t) ? Number(moved.t[0]) : 0);
    };
    /** The box is at `value`: written to the film and shown by the field. */
    const placed = async (value, what) => {
      let field, film;
      for (const end = Date.now() + 20_000; Date.now() < end;) {
        [field, film] = [await x.inputValue(), await written()];
        if (field === String(value) && film === value) return;
        await page.waitForTimeout(100);
      }
      assert.fail(`${what}: X should be ${value}; the field shows ${field}, the film has ${film}`);
    };
    /** The field shows `value` (while it is edited: nothing is written yet). */
    const shows = async (value, what) => {
      let field;
      for (const end = Date.now() + 10_000; Date.now() < end;) {
        if ((field = await x.inputValue()) === String(value)) return;
        await page.waitForTimeout(50);
      }
      assert.fail(`${what}: the field should show ${value}; it shows ${field}`);
    };
    await run({ page, x, placed, shows });
  } finally {
    await browser?.close();
    await editor?.close();
    for (const [n, value] of saved) {
      if (value === undefined) delete process.env[n];
      else process.env[n] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('a number field at a negative value: arrows and a drag step from it, and a typed change is made once', { timeout: 180_000 }, async () => {
  await withPicture('Negative X', async ({ page, x, placed, shows }) => {
    assert.equal(await x.inputValue(), '100');
    await x.fill('(-300)');
    await x.press('Enter');
    await placed(-300, 'a negative place, typed in brackets');

    /* the field shows -300: an arrow steps from that value, and Enter keeps where the arrows left it */
    await x.focus();
    await x.press('ArrowUp');
    await x.press('ArrowUp');
    await shows(-298, 'two arrows up from -300');
    await x.press('Enter');
    await placed(-298, 'two arrows up from -300');

    /* the mark at the field's left, dragged 30 px to the right: five steps of 6 px */
    const mark = await x.locator('xpath=preceding-sibling::span[1]').boundingBox();
    const from = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i += 1) await page.mouse.move(from.x + i * 6, from.y);
    await shows(-293, 'the mark dragged five steps right from -298');
    await page.mouse.up();
    await placed(-293, 'the mark dragged five steps right from -298');

    /* a change is made once, from the value the edit started at. Typed at a person's pace: the picture follows each
       key, and where it is drawn comes back as the field's value before the next */
    await x.focus();
    await x.pressSequentially('-50', { delay: 300 });
    await x.press('Enter');
    await placed(-343, '-50 typed at -293');
    await x.focus();
    await x.pressSequentially('+20', { delay: 300 });
    await x.press('Enter');
    await placed(-323, '+20 typed at -343');
  });
});
