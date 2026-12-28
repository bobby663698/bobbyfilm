import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmOf, formatMoment, requestRefs, resolveTarget, timeOf } from '../chat/src/lib/home-target.ts';

const projects = [
  { id: 'mix', name: '包款混剪精选' },
  { id: 'mix2', name: '包款混剪精选' },
  { id: 'short', name: '混剪' },
  { id: 'bags', name: '包款' },
];

test('a line naming an existing project goes there; the longest name wins; duplicates are candidates, never a new project', () => {
  const sentence = '把包款混剪精选第 06 条 9.1 秒字幕下移，其余不动';
  const one = resolveTarget(sentence, [projects[0], projects[2], projects[3]]);
  assert.equal(one.kind, 'project');
  assert.equal(one.kind === 'project' && one.project.id, 'mix', 'longest project name wins');
  const twice = resolveTarget(sentence, projects);
  assert.equal(twice.kind, 'ambiguous');
  assert.deepEqual(twice.kind === 'ambiguous' && twice.candidates.map((p) => p.id), ['mix', 'mix2']);
  assert.deepEqual(resolveTarget('剪一条新的旅行视频', projects), { kind: 'new' });
  assert.deepEqual(resolveTarget('把包款混剪精选第 06 条改一下', projects, 'new'), { kind: 'new' }, 'the person chose a new project');
  const picked = resolveTarget('把包款混剪精选第 06 条改一下', projects, 'mix2');
  assert.equal(picked.kind === 'project' && picked.project.id, 'mix2', 'picked from the candidates');
});

test('the film and the moment a line names: "第 06 条" and "9.1 秒" shown as 06 and 00:09.100', () => {
  assert.equal(filmOf('把包款混剪精选第 06 条 9.1 秒字幕下移'), '06');
  assert.equal(filmOf('第6条重新导出'), '06');
  assert.equal(filmOf('#12 的字幕'), '12');
  assert.equal(filmOf('没有指定影片'), undefined);
  assert.equal(timeOf('9.1 秒'), '00:09.100');
  assert.equal(timeOf('00:09.100'), '00:09.100');
  assert.equal(timeOf('1:02'), '01:02.000');
  assert.equal(timeOf('0:09.5'), '00:09.500');
  assert.equal(timeOf('12.5s'), '00:12.500');
  assert.equal(timeOf('没有时间'), undefined);
  assert.equal(formatMoment(3723), '62:03.000');
  assert.deepEqual(requestRefs('把包款混剪精选第 06 条 9.1 秒字幕下移，其余不动'), { film: '06', time: '00:09.100' });
  assert.deepEqual(requestRefs('把字幕改一下'), {});
});
