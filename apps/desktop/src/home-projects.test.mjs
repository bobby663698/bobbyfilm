import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedOf, formatDuration, homeSummary, posterFor, projectNameFromFile } from '../chat/src/lib/home-projects.ts';

test('a project started by dropping files takes its name from the first file, without its ending', () => {
  assert.equal(projectNameFromFile('包款混剪 06.mp4', '未命名'), '包款混剪 06');
  assert.equal(projectNameFromFile('C:\\clips\\interview.final.mov', 'Untitled'), 'interview.final');
  assert.equal(projectNameFromFile('   ', '未命名'), '未命名');
});

test('the cards say how long a project runs and how many of its clips passed; no clips, no count', () => {
  assert.equal(formatDuration(344), '05:44');
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(3723), '1:02:03');
  assert.equal(approvedOf({ id: 'a', name: 'A', openedAt: 0, clips: 14 }), 0);
  assert.equal(approvedOf({ id: 'a', name: 'A', openedAt: 0, clips: 14, approved: 3 }), 3);
  assert.equal(approvedOf({ id: 'a', name: 'A', openedAt: 0, clips: 14, approved: 99 }), 14, 'never more than the clips');
  assert.equal(approvedOf({ id: 'a', name: 'A', openedAt: 0 }), 0);
  assert.deepEqual(homeSummary([{ id: 'a', name: 'A', openedAt: 0, clips: 14 }, { id: 'b', name: 'B', openedAt: 0 }, { id: 'c', name: 'C', openedAt: 0, clips: 9 }]), { count: 3, clips: 23 });
  assert.equal(posterFor({ id: 'a', coverVersion: 'v2' }), '/api/projects/a/poster?design=v2');
  assert.equal(posterFor({ id: 'a' }), undefined, 'no confirmed cover: the card keeps its gradient');
});
