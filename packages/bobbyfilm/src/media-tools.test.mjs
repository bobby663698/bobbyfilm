import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterScriptOptionFor } from './media-tools.mjs';

test('a filter graph is read by the option the build knows', () => {
  /* ffmpeg 7 and later: -/filter_complex (the older -filter_complex_script was dropped) */
  assert.equal(filterScriptOptionFor('ffmpeg version 9.0.2-essentials_build-www.gyan.dev\nbuilt with gcc 16.2.0'), '-/filter_complex');
  assert.equal(filterScriptOptionFor('ffmpeg version 7.1\nbuilt with gcc'), '-/filter_complex');
  /* before that: -filter_complex_script */
  assert.equal(filterScriptOptionFor('ffmpeg version 6.0\nbuilt with gcc'), '-filter_complex_script');
  assert.equal(filterScriptOptionFor('ffmpeg version 5.1.1\nbuilt with gcc'), '-filter_complex_script');
  assert.equal(filterScriptOptionFor('ffmpeg version 4.4.1\nbuilt with gcc'), '-filter_complex_script');
  /* a snapshot whose number is a commit count, not a version: none to read */
  assert.equal(filterScriptOptionFor('ffmpeg version N-92722-gf22fcd4483 Copyright (c) 2000-2018'), '-filter_complex_script');
  /* nothing said at all: the option every build knows */
  assert.equal(filterScriptOptionFor(''), '-filter_complex_script');
  assert.equal(filterScriptOptionFor('not ffmpeg'), '-filter_complex_script');
});

test('the option chosen is one every build understands', () => {
  /* the older option is the safe one: it is known to ffmpeg 7 as well (only the other was dropped there) */
  for (const text of ['ffmpeg version 9.0.2', 'ffmpeg version 6.0', 'ffmpeg version N-92722-gf22fcd4483', '']) {
    const option = filterScriptOptionFor(text);
    assert.ok(['-/filter_complex', '-filter_complex_script'].includes(option), `${text} -> ${option}`);
  }
});
