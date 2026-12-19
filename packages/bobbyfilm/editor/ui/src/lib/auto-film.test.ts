import assert from 'node:assert/strict';
import test from 'node:test';

import { autoFilmLines, autoFilmTitle, buildAutoFilm, escapeHtml } from './auto-film.ts';

const fallback = ['一句话短片', '从一个想法开始', '让画面跟着故事走', '现在就试试'];

test('the first sentence names the draft', () => {
  assert.equal(autoFilmTitle('  做一支咖啡广告。讲清晨。  ', fallback[0]!), '做一支咖啡广告');
  assert.equal(autoFilmTitle('   ', fallback[0]!), '一句话短片');
});

test('later sentences become the cards, short drafts use the fallback', () => {
  assert.deepEqual(autoFilmLines('咖啡。第一段。第二段。第三段。', fallback), ['第一段', '第二段', '第三段']);
  assert.deepEqual(autoFilmLines('咖啡', fallback.slice(1)), ['从一个想法开始', '让画面跟着故事走', '现在就试试']);
});

test('the page escapes the words and exposes a deterministic film clock', () => {
  const plan = buildAutoFilm('A <b> & "B"', fallback);
  assert.match(plan.page.html, /A &lt;b&gt; &amp; &quot;B&quot;/);
  assert.match(plan.page.html, /window\.film = \{/);
  assert.match(plan.page.html, /duration: 12/);
  assert.match(plan.page.html, /frame\(t\)/);
});

test('the plan is one twelve-second page clip', () => {
  const plan = buildAutoFilm('开场。一点。二点。三点。', fallback);
  assert.equal(plan.page.name, 'auto-film');
  assert.deepEqual(plan.clip, { src: 'transitions/auto-film.html', at: 0, time: [0, 12] });
  assert.equal(plan.seconds, 12);
  assert.equal(plan.lines.length, 3);
});

test('escapeHtml handles every HTML metacharacter', () => {
  assert.equal(escapeHtml(`<&"'>`), '&lt;&amp;&quot;&#39;&gt;');
});
