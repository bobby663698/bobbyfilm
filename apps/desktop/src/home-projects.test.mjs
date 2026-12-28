import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmCountOf, formatDuration, homeSummary, posterFor, projectNameFromFile, reviewOf } from '../chat/src/lib/home-projects.ts';

test('a project started by dropping files takes its name from the first file, without its ending', () => {
  assert.equal(projectNameFromFile('包款混剪 06.mp4', '未命名'), '包款混剪 06');
  assert.equal(projectNameFromFile('C://clips//interview.final.mov', 'Untitled'), 'interview.final');
  assert.equal(projectNameFromFile('   ', '未命名'), '未命名');
});

test('the cards count films (not clips) and their length; a project with no count yet shows none', () => {
  assert.equal(formatDuration(344), '05:44');
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(3723), '1:02:03');
  assert.equal(filmCountOf({ id: 'a', name: 'A', openedAt: 0, films: 14 }), 14);
  assert.equal(filmCountOf({ id: 'a', name: 'A', openedAt: 0, clips: 28 }), 0, 'clips alone are not films');
  assert.equal(filmCountOf({ id: 'a', name: 'A', openedAt: 0, films: 0 }), 0);
  assert.deepEqual(homeSummary([
    { id: 'a', name: 'A', openedAt: 0, films: 14 },
    { id: 'b', name: 'B', openedAt: 0 },
    { id: 'c', name: 'C', openedAt: 0, films: 9, clips: 30 },
  ]), { count: 3, films: 23 });
  assert.equal(posterFor({ id: 'a', coverVersion: 'v2' }), '/api/projects/a/poster?design=v2');
  assert.equal(posterFor({ id: 'a' }), undefined, 'no confirmed cover: the card keeps its gradient');
});

test('review progress is shown only when the project has review data: never 0 of N by default', () => {
  assert.equal(reviewOf({ id: 'a', name: 'A', openedAt: 0, films: 14 }), null);
  assert.equal(reviewOf({ id: 'a', name: 'A', openedAt: 0, films: 14, clips: 28 }), null);
  assert.deepEqual(reviewOf({ id: 'a', name: 'A', openedAt: 0, films: 14, approved: 3 }), { passed: 3, total: 14 });
  assert.deepEqual(reviewOf({ id: 'a', name: 'A', openedAt: 0, films: 14, approved: 99 }), { passed: 14, total: 14 }, 'never more than the films');
  assert.equal(reviewOf({ id: 'a', name: 'A', openedAt: 0, approved: 2 }), null, 'no films counted, no progress');
});
