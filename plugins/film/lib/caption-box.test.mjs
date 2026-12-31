import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { open } from './shared.mjs';
import { captionBlockHeight } from '../server/jianying-captions.mjs';

test('portrait cue backgrounds cover all lines, including a manual break, without replacing author styles', { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-cue-height-'));
  const text = 'and this is our\nMontaigne BB.';
  const second = 'I love how\nthe compartment design,';
  writeFileSync(join(root, 'test.vtt'), `WEBVTT

STYLE
::cue(#custom) { background: transparent; font-size: 71px; line-height: 1.5; padding: 2px; }
::cue(#wide) { --size: 5cqh; --box: rgb(11, 22, 33); }

5
00:00:08.867 --> 00:00:11.133
${text}

6
00:00:11.133 --> 00:00:13.433
${second}

custom
00:00:13.433 --> 00:00:14.500
${text}

wide
00:00:14.500 --> 00:00:15.900
${second}
`);
  writeFileSync(join(root, 'stage.html'), '<!doctype html><body><script>window.film={duration:16,width:1080,height:1920,frame(){}}</script>');
  writeFileSync(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [
    { captions: { kind: 'captions', src: 'test.vtt' } },
    { clips: [{ id: 'bg', src: 'stage.html', time: [0, 16] }] },
  ] }));
  const s = await open(root);
  try {
    const get = async (t) => {
      await s.film.seek(t);
      return s.film.page.locator('.cue-text').evaluate(el => {
        const css = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const words = el.querySelector('.cue-words').getBoundingClientRect();
        return {
          text: el.textContent, bg: css.backgroundColor, font: css.fontSize, padding: css.padding,
          lines: Math.round(words.height / parseFloat(css.lineHeight)),
          covers: box.top <= words.top && box.bottom >= words.bottom && box.left <= words.left && box.right >= words.right,
          inside: box.left >= 0 && box.right <= 1080 && box.bottom <= 1920,
        };
      });
    };
    const original = await get(9.6);
    assert.equal(original.text, text);
    assert.ok(original.covers, 'the first line must also be inside the background box');
    assert.equal(original.font, '54px');
    assert.equal(original.lines, 2);
    assert.equal(original.bg, 'rgba(0, 0, 0, 0.8)');
    const longer = await get(12.0);
    assert.equal(longer.text, second);
    assert.equal(longer.lines, 2);
    assert.ok(longer.covers && longer.inside);
    const custom = await get(13.7);
    assert.equal(custom.font, '71px');
    assert.equal(custom.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(custom.padding, '2px');
    const wide = await get(15);
    assert.equal(wide.font, '96px');
    assert.equal(wide.bg, 'rgb(11, 22, 33)');
    assert.ok(wide.covers && wide.inside, 'wrapped lines must all have a background');
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('draft export measures default captions on the short edge and honors explicit height-relative sizes', () => {
  const portrait = { width: 1080, height: 1920 };
  assert.equal(captionBlockHeight({ css: {} }, portrait, 'and this is our\nMontaigne BB.'), 135);
  assert.equal(captionBlockHeight({ css: { '--size': '5cqh' } }, portrait, 'one\ntwo'), 240);
  assert.equal(captionBlockHeight({ css: {} }, { width: 1920, height: 1080 }, 'one\ntwo'), 135);
});
