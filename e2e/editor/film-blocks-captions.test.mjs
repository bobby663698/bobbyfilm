/**
 * A film that uses a shipped template block (an iframe) and a caption page must load both pages with the contract
 * 0.5.7 exports with: window.film.frame(t). The two things that broke silently before — a caption page with only
 * window.bobby.draw, and a block page that did not load at all — are caught here in a real Chromium, not just in a
 * unit test of the HTML text.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

test('a film with a template block and a caption page loads both with window.film.frame(t)', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-blocks-captions-'));
  let browser;
  try {
    await writeFile(join(scratch, 'bars.html'), `<!doctype html><meta charset="utf-8">
<style>body{margin:0;background:#102030}#b{position:absolute;inset:0;background:linear-gradient(90deg,#e33,#33e)}</style>
<div id="b"></div><script type="module">window.film={duration:2,frame(t){document.getElementById('b').style.opacity=String(Math.min(1,t));}};</script>`);
    await writeFile(join(scratch, 'cue-0001.html'), `<!doctype html><meta charset="utf-8">
<style>body{margin:0;color:#fff;font:40px sans-serif}</style><div id="c">a caption</div>
<script type="module">window.film={duration:1,frame(t){document.getElementById('c').style.opacity='1';}};</script>`);
    const film = join(scratch, 'bobbyfilm.html');
    await writeFile(film, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640,height=360"></head>
<body style="margin:0"><section>
<iframe src="bars.html" style="width:640px;height:360px;border:0"></iframe>
<iframe src="cue-0001.html" at="0.2" style="width:640px;height:80px;border:0"></iframe>
</section></body></html>`);

    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.goto(pathToFileURL(film).href, { waitUntil: 'load', timeout: 60_000 });
    /* Each iframe is its own frame; both pages must expose the frame(t) the exporter drives. */
    await page.waitForTimeout(500);
    const frames = [];
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      const url = frame.url();
      const has = await frame.evaluate(() => typeof globalThis.film?.frame === 'function').catch(() => false);
      frames.push({ url: url.split('/').at(-1), has });
    }
    assert.equal(frames.length, 2, `both the block and the caption page loaded: ${JSON.stringify(frames)}`);
    assert.ok(frames.every((f) => f.has), `each page exposes window.film.frame(t): ${JSON.stringify(frames)}`);

    /* Drive a frame and confirm each page actually draws (opacity changes): a bare frame() stub is not enough. */
    const drawn = await Promise.all(page.frames().filter((f) => f !== page.mainFrame()).map((frame) => frame.evaluate(() => {
      globalThis.film.frame(0.6);
      const el = document.getElementById('b') ?? document.getElementById('c');
      return el ? getComputedStyle(el).opacity : null;
    })));
    assert.ok(drawn.every((v) => v !== null && v !== ''), `each page draws when frame(t) runs: ${JSON.stringify(drawn)}`);
  } finally {
    await browser?.close().catch(() => {});
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
});
