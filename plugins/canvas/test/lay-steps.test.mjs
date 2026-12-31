import { test } from 'node:test';
import assert from 'node:assert/strict';
import { independentAdds, laySteps } from '../actions.mjs';

const note = (id, text = '06') => ({ op: 'add', kind: 'note', id, text });
const board = (...ids) => ({ nodes: ids.map((id) => ({ id, x: 0, y: 0, text: id })), edges: [] });

test('a client never sends an unversioned change to an older Editor, but can add independent notes', async () => {
  const sent = [];
  const ask = async (ops) => { sent.push(ops); return { ok: true }; };
  for (const ops of [[{ op: 'set', id: 'a', x: 5 }], [note('b'), { op: 'remove', id: 'a' }]]) {
    const attempt = await laySteps(ask, ops, undefined, 'main');
    assert.equal(attempt.review, true);
    assert.equal(attempt.reason, 'missing_base');
  }
  assert.deepEqual(sent, []);
  assert.equal((await laySteps(ask, [note('b')])).answer.ok, true);
  assert.deepEqual(sent, [[note('b')]]);
});

test('independent adds thought out on a stale rev are read again and laid on the board as it is now (once)', async () => {
  const calls = [];
  const ask = async (ops, base, boardId) => {
    calls.push([ops === undefined ? 'read' : 'ops', base, boardId]);
    if (ops === undefined) return { ok: true, canvas: board('mine'), rev: 'main:r2', board: 'main' };
    if (base === 'main:r1') return { ok: false, code: 3, rev: 'main:r2', board: 'main', canvas: board('mine'), text: 'the board changed' };
    return { ok: true, added: ['n'], rev: 'main:r3', board: 'main', canvas: board('mine', 'n') };
  };
  const { answer, again, review } = await laySteps(ask, [note('n')], 'main:r1');
  assert.equal(answer.ok, true);
  assert.equal(again, undefined);
  assert.equal(review, undefined);
  assert.deepEqual(calls, [['ops', 'main:r1', undefined], ['read', undefined, 'main'], ['ops', 'main:r2', 'main']], 'the retry stays on the board base was read from, at its rev as it is now');
});

test('a board asked for explicitly is the one read again and written, even when base names another', async () => {
  const calls = [];
  const ask = async (ops, base, boardId) => {
    calls.push([ops === undefined ? 'read' : 'ops', base, boardId]);
    if (ops === undefined) return { ok: true, canvas: board(), rev: 'k3x9:r2', board: 'k3x9' };
    if (base !== 'k3x9:r2') return { ok: false, code: 3, rev: 'k3x9:r2', board: 'k3x9', canvas: board() };
    return { ok: true, added: ['n'], rev: 'k3x9:r3', board: 'k3x9', canvas: board('n') };
  };
  const { answer } = await laySteps(ask, [note('n')], 'main:r1', 'k3x9');
  assert.equal(answer.ok, true);
  assert.deepEqual(calls, [['ops', 'main:r1', 'k3x9'], ['read', undefined, 'k3x9'], ['ops', 'k3x9:r2', 'k3x9']]);
});

test('a step that changes or depends on a node as it was stops on conflict: nothing is retried, the conflict is given back', async () => {
  for (const steps of [
    [{ op: 'set', id: 'a', x: 55 }],
    [{ op: 'set', id: 'a', text: '旧计划' }],
    [{ op: 'remove', id: 'a' }],
    [note('c'), { op: 'set', id: 'a', text: '旧计划' }],
    [{ op: 'add', kind: 'file', path: 'assets/a.png', x: 0, y: 0 }],
    [note('a')],
    [{ op: 'add', kind: 'note', id: 'c', text: 'x', color: 'red' }],
  ]) {
    const calls = [];
    const ask = async (ops, base, boardId) => {
      calls.push([ops === undefined ? 'read' : 'ops', base, boardId]);
      return { ok: false, code: 3, rev: 'main:r2', board: 'main', canvas: board('a'), text: 'the board changed since rev main:r1' };
    };
    const { answer, again, review, reason } = await laySteps(ask, steps, 'main:r1');
    assert.equal(answer.code, 3);
    assert.equal(again, undefined);
    assert.equal(review, true);
    assert.equal(reason, 'requires_review');
    assert.equal(calls.length, 1, `nothing retried for ${JSON.stringify(steps)}`);
  }
});

test('an add whose id the board already has (or twice in one batch) is not independent', () => {
  assert.equal(independentAdds([note('a')], board('a')), false);
  assert.equal(independentAdds([note('b'), note('b')], board('a')), false);
  assert.equal(independentAdds([note('b'), note('c')], board('a')), true);
  assert.equal(independentAdds([], board('a')), false);
  assert.equal(independentAdds(undefined, board('a')), false);
});

test('when the board changes again meanwhile, nothing is taken and the caller is told', async () => {
  const ask = async (ops) => (ops === undefined ? { ok: true, canvas: board(), rev: 'main:r2', board: 'main' } : { ok: false, code: 3, rev: 'main:r3', board: 'main', canvas: board(), text: 'moved again' });
  const { answer, again, review } = await laySteps(ask, [note('n')], 'main:r1');
  assert.equal(again, true);
  assert.equal(review, true);
  assert.equal(answer.ok, false);
});

test('a fresh read where the id was taken meanwhile stops instead of retrying', async () => {
  const calls = [];
  const ask = async (ops, base, boardId) => {
    calls.push([ops === undefined ? 'read' : 'ops', base, boardId]);
    if (ops === undefined) return { ok: true, canvas: board('n'), rev: 'main:r2', board: 'main' };
    if (base === 'main:r1') return { ok: false, code: 3, rev: 'main:r2', board: 'main', canvas: board() };
    return { ok: false, code: 3, rev: 'main:r2', board: 'main', canvas: board('n') };
  };
  const { answer, review, reason } = await laySteps(ask, [note('n')], 'main:r1');
  assert.equal(answer.code, 3);
  assert.equal(review, true);
  assert.equal(reason, 'target_changed');
  assert.equal(calls.length, 2);
});

test('a conflict on another board than base names is not retried', async () => {
  const calls = [];
  const ask = async (ops, base, boardId) => {
    calls.push([ops === undefined ? 'read' : 'ops', base, boardId]);
    return { ok: false, code: 3, rev: 'k3x9:r2', board: 'k3x9', canvas: board(), text: 'changed' };
  };
  const { answer, review, reason } = await laySteps(ask, [note('n')], 'main:r1', 'main');
  assert.equal(answer.code, 3);
  assert.equal(review, true);
  assert.equal(reason, 'target');
  assert.equal(calls.length, 1);
});

test('other failures are not retried', async () => {
  const calls = [];
  const ask = async (ops) => { calls.push(ops); return { ok: false, code: 2, text: 'bad step' }; };
  const { answer, again, review } = await laySteps(ask, [note('n')], 'main:r1');
  assert.equal(answer.code, 2);
  assert.equal(again, undefined);
  assert.equal(review, undefined);
  assert.equal(calls.length, 1);
});

test('a read that fails after a conflict is given back as it is', async () => {
  const ask = async (ops) => (ops === undefined ? { ok: false, code: 2, text: 'no editor' } : { ok: false, code: 3, rev: 'main:r2', board: 'main', canvas: board() });
  const { answer, again } = await laySteps(ask, [note('n')], 'main:r1');
  assert.equal(answer.ok, false);
  assert.equal(answer.text, 'no editor');
  assert.equal(again, undefined);
});
