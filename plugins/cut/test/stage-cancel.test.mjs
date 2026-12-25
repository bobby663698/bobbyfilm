import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';

const at = (left, top, width, height, more) => `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;margin:0;${more}`;
/* a 9:16 page of words and boxes, each named by its id */
const CARD = `<!doctype html><body style="margin:0;background:#222">
  <h1 id="title" style="${at(100, 200, 400, 80, 'font:700 64px sans-serif;color:#fff')}">Parcel</h1>
  <p id="sub" style="${at(100, 400, 400, 50, 'font:40px sans-serif;color:#fff')}">On time</p>
  <div id="box1" style="${at(100, 600, 300, 200, 'background:#e33')}"></div>
  <div id="box2" style="${at(600, 600, 300, 200, 'background:#33e')}"></div>
  <div id="box3" style="${at(100, 1200, 400, 300, 'background:#3a3')}"></div>
<script>window.film={duration:4,frame(){}}</script></body>`;

// CUT05: a gesture the system takes away (pointercancel / lost capture) must undo its preview and write nothing.
/**
 * Editor on a project of one page clip (CARD, 1080 × 1920), the Layers panel open; `run` gets the page and helpers.
 * `chat`: inside an app with a chat, where ⌘ (Ctrl) held draws a box to point at instead of selecting. `again`: the
 * page shown a second time after it, by another clip (a paste then gives the first clip a page of its own).
 */
async function withCard(name, run, { chat = false, again = false, mixed = false } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-layer-selection-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`BOBBYFILM_${n}`, process.env[`BOBBYFILM_${n}`]]));
  for (const n of names) process.env[`BOBBYFILM_${n}`] = join(scratch, n.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, name);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), CARD);
    const clips = [{ id: 'card', src: 'card.html', time: [0, 4] }, ...(again ? [{ id: 'again', src: 'card.html', at: 4, time: [0, 4] }] : [])];
    const tracks = [{ clips }];
    if (mixed) {
      await writeFile(join(root, 'other.html'), CARD.replace('Parcel', 'Second page').replace('On time', 'Other text'));
      const still = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvE0AAAAASUVORK5CYII=', 'base64');
      await writeFile(join(root, 'still.png'), still);
      tracks.unshift({ clips: [{ id: 'other', src: 'other.html', time: [0, 4] }] }, { clips: [{ id: 'still', src: 'still.png', time: [0, 4] }] });
    }
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks }));
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.addInitScript((withChat) => {
      localStorage.setItem('bobbyfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { layers: { open: true, edge: 'left', size: 240 } } } } }));
      if (withChat) window.bobbyfilmHost = { version: 1, refer: () => {} };
    }, chat);
    await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
    const shownFilm = '[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])';
    const film = page.locator(shownFilm);
    await film.waitFor({ state: 'visible' });
    await page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: 'On time' }).waitFor({ state: 'visible' });
    /* Measure after the portrait frame fits its selection overlay, accounting for the frame's one-pixel bleed.
       Take the rectangle in the same evaluation as the wait: the viewer can swap its frame between the two. */
    const box = await page.waitForFunction((selector) => {
      const frame = document.querySelector(selector)?.getBoundingClientRect();
      const overlay = document.querySelector('[data-film-select]')?.getBoundingClientRect();
      if (!frame || !overlay || frame.top < 0 || Math.abs(frame.width - overlay.width) > 4 || Math.abs(frame.height - overlay.height) > 4) return false;
      return { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
    }, shownFilm).then((handle) => handle.jsonValue());
    const scale = box.width / 1080;
    /** A point of the film (its px) on the screen. */
    const on = (x, y) => ({ x: box.x + x * scale, y: box.y + y * scale });
    /* waits by the clock, not by tries: a slow machine draws a new page later */
    const until = async (check, what, wait = 20_000) => {
      for (const end = Date.now() + wait; ;) {
        if (await check()) return;
        if (Date.now() >= end) break;
        await page.waitForTimeout(100);
      }
      assert.fail(`${what}; selection: ${JSON.stringify(await selection())}`);
    };
    /** What is selected on the picture: how many layers together (null: not several), the Layers rows selected, and
        the blue boxes drawn over the picture (their left tops, film px). */
    const selection = () => page.evaluate(({ x, y, scale: k }) => {
      const many = /(\d+) layers selected/.exec(document.querySelector('[data-inspector-workspace]')?.getAttribute('aria-label') ?? '');
      const boxes = [...document.querySelectorAll('[data-film-select] div')].filter((d) => /solid/.test(d.style.border));
      return {
        many: many ? Number(many[1]) : null,
        rows: [...document.querySelectorAll('[data-layers-panel] [role="treeitem"][aria-selected="true"]')].map((r) => r.textContent),
        boxes: boxes.map((d) => { const r = d.getBoundingClientRect(); return [Math.round((r.left - x) / k), Math.round((r.top - y) / k)]; }),
      };
    }, { x: box.x, y: box.y, scale });
    /** The pointer off the picture (no outline under it), on the timeline's empty end. */
    const away = async () => {
      const timeline = await page.locator('[data-timeline]').boundingBox();
      await page.mouse.move(timeline.x + timeline.width - 30, timeline.y + timeline.height - 10);
    };
    const drag = async (from, to) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
      await page.mouse.up();
    };
    const pageText = () => readFile(join(root, 'card.html'), 'utf8');
    const filmText = () => readFile(join(root, 'bobbyfilm.html'), 'utf8');
    const overrides = async () => {
      const { doc } = readFilmFile(await readFile(join(root, 'bobbyfilm.html'), 'utf8'));
      return doc.tracks[0].clips[0].overrides ?? [];
    };
    /** A click on the film at (x, y), with these keys held. */
    const click = async ({ x, y }, keys = []) => {
      for (const key of keys) await page.keyboard.down(key);
      await page.mouse.click(x, y);
      for (const key of keys) await page.keyboard.up(key);
    };
    await run({ page, on, until, selection, away, drag, click, pageText, filmText, overrides });
  } finally {
    await browser?.close();
    await editor?.close();
    for (const [n, value] of saved) {
      if (value === undefined) delete process.env[n];
      else process.env[n] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
}


test('a layer drag the system cancels writes nothing and leaves the film as it was', { timeout: 120_000 }, async () => {
  await withCard('CancelStage', async ({ page, on, until, selection, away, pageText, filmText, overrides }) => {
    const html0 = await filmText();
    const page0 = await pageText();
    /* the text layer in hand (its move drags the layer) */
    await page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: 'On time' }).click();
    await until(async () => (await selection()).rows.includes('On time'), 'the layer is in hand');
    const from = on(300, 425);
    const to = on(300, 600);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x, from.y + ((to.y - from.y) * i) / 8);
    await page.waitForTimeout(150);
    /* the system takes the pointer: as Esc, the gesture is given up */
    await page.evaluate(() => {
      const host = document.querySelector('[data-film-select]');
      host?.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 1 }));
    });
    await page.mouse.up();
    await page.waitForTimeout(500);
    assert.deepEqual(await overrides(), [], 'no override is written by a cancelled drag');
    assert.equal(await filmText(), html0, 'bobbyfilm.html is untouched');
    assert.equal(await pageText(), page0, 'the page is untouched');
  });
});

test('the same drag released normally writes one move (the cancel path does not block a real one)', { timeout: 120_000 }, async () => {
  await withCard('CommitStage', async ({ page, on, until, selection, filmText, overrides }) => {
    const html0 = await filmText();
    await page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: 'On time' }).click();
    await until(async () => (await selection()).rows.includes('On time'), 'the layer is in hand');
    const from = on(300, 425);
    const to = on(300, 600);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x, from.y + ((to.y - from.y) * i) / 8);
    await page.mouse.up();
    await until(async () => (await overrides()).length === 1, 'the drag is written once');
    assert.notEqual(await filmText(), html0, 'bobbyfilm.html carries the move');
  });
});
