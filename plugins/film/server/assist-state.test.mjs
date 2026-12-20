// @ts-check
/* The state a controlled edit leaves with the project: only a small status, never a person's preferences. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseState, readAssistState, writeAssistState } from './assist-state.mjs';

test('assist state round-trips a status and refuses an unknown one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-assist-state-'));
  try {
    assert.equal(await readAssistState(root), null);
    const state = { planId: 'ap-1', project: 'A', status: 'applied', clipId: 'c1', src: 'closeup.mp4', rev: 'r1', at: 1234, filmMs: [1000, 5000] };
    assert.deepEqual(await writeAssistState(root, state), state);
    assert.deepEqual(await readAssistState(root), state);
    assert.ok((await readFile(join(root, '.bobbyfilm', 'assist-state.json'), 'utf8')).includes('"status": "applied"'));
    assert.equal(parseState({ ...state, status: 'running' }), null);
    assert.equal(parseState({ ...state, src: 'x'.repeat(600) }).src.length, 500);
    await assert.rejects(() => writeAssistState(root, { ...state, status: 'running' }));
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
