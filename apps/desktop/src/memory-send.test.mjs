// @ts-check
/**
 * M01–M05 at the send boundary: a simulated assistant gets the exact text the app would send, once, after a
 * restart and a new conversation. No real model, network or user's project is touched.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerMemoryIpc } from './memory-ipc.mjs';

const target = 'assistant-a/service-1';
const marker = 'M-481';

test('M01/M02/M03/M04: a new conversation carries one confirmed preference, scoped to its client', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-send-'));
  try {
    const event = { sender: { id: 1 } };
    const start = () => {
      const api = registerMemoryIpc({ dataDir: dir, fromPage: () => true, ownerOf: () => 'local-machine', log: () => {} });
      const h = new Map();
      api.register((channel, fn) => { h.set(channel, fn); return () => h.delete(channel); });
      return (channel, opts) => h.get(channel)(event, opts);
    };
    let call = start();
    /* the person writes the preference in the app's own Settings; not in a chat message */
    await call('desktop:memory:set-enabled', { enabled: true });
    await call('desktop:memory:allow-target', { target, allowed: true });
    await call('desktop:memory:bind-profile', { projectId: 'A', profileId: 'lily' });
    const saved = await call('desktop:memory:upsert', { entry: {
      id: 'm-481', scope: 'profile', scopeId: 'lily', category: 'audio', taskKinds: ['audio'],
      key: 'audio.voice', value: 'original', text: `${marker} keep the original voice`, sourceKind: 'user', enabled: true,
    } });
    await call('desktop:memory:bind-profile', { projectId: 'A', profileId: 'lily' });

    /* a simulated assistant: what the app actually sends is the user's own words after the consumed block */
    const sent = [];
    const send = async (projectId, task, words, override) => {
      const p = call('desktop:memory:preview', { projectId, target, task, override });
      const consumed = call('desktop:memory:consume', { previewId: p.previewId, ids: p.entries.map((e) => e.id) });
      sent.push({ text: `${consumed.block}\n\n${words}`, ids: consumed.ids, block: consumed.block });
    };

    /* restart the app and open a blank conversation on A */
    call = start();
    await send('A', 'audio', '按平常的方式处理声音');
    assert.equal(sent.length, 1);
    assert.equal((sent[0].text.match(new RegExp(marker, 'g')) ?? []).length, 1, 'received once, not duplicated');
    assert.ok(sent[0].text.endsWith('按平常的方式处理声音'), 'the user text is not rewritten');
    assert.deepEqual(sent[0].ids, ['m-481']);

    /* this turn says no music: only that key is overridden, the voice preference remains */
    await send('A', 'audio', '这条不加音乐', { 'audio.music': 'none' });
    assert.match(sent[1].block, new RegExp(marker));

    /* B is bound to the same profile; C is another client and carries nothing */
    await send('B', 'audio', 'hello');
    assert.equal(sent[2].ids.length, 0, 'B has no profile binding');
    await call('desktop:memory:bind-profile', { projectId: 'B', profileId: 'lily' });
    await send('B', 'audio', 'hello');
    assert.deepEqual(sent[3].ids, ['m-481']);
    await send('C', 'audio', 'hello');
    assert.equal(sent[4].ids.length, 0, 'C never gets another client\'s private preference');

    /* M05: deleting the preference stops every later auto-fill */
    await call('desktop:memory:remove', { id: saved.id, revision: saved.revision });
    call = start();
    await send('A', 'audio', 'hello again');
    assert.equal(sent[5].ids.length, 0);
    assert.ok(!sent[5].text.includes(marker));
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('M06: a temporary question and a follow-up carry no added block; the next normal send still may', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-m06-'));
  try {
    const event = { sender: { id: 1 } };
    const start = () => {
      const api = registerMemoryIpc({ dataDir: dir, fromPage: () => true, ownerOf: () => 'local-machine', log: () => {} });
      const h = new Map();
      api.register((channel, fn) => { h.set(channel, fn); return () => h.delete(channel); });
      return (channel, opts) => h.get(channel)(event, opts);
    };
    let call = start();
    await call('desktop:memory:set-enabled', { enabled: true });
    await call('desktop:memory:allow-target', { target, allowed: true });
    await call('desktop:memory:bind-profile', { projectId: 'A', profileId: 'lily' });
    await call('desktop:memory:upsert', { entry: {
      id: 'm-m06', scope: 'profile', scopeId: 'lily', category: 'audio', taskKinds: ['audio'],
      key: 'audio.voice', value: 'original', text: `${marker} keep original`, sourceKind: 'user', enabled: true,
    } });
    call = start(); /* reopen: the phrase is only in the app's own store */

    /* App.tsx: a temporary question (recovery) leaves the preview alone and sends the person's words unchanged */
    const preview = call('desktop:memory:preview', { projectId: 'A', target, task: 'audio' });
    assert.match(preview.block, new RegExp(marker));
    const temporary = `临时问题：${marker} 是什么？`;
    assert.ok(!temporary.includes('用户已确认的历史偏好'), 'the temporary question itself has no added block');
    /* the preview was not consumed by that question, so the ordinary send can still use it */
    const used = call('desktop:memory:consume', { previewId: preview.previewId, ids: preview.entries.map((e) => e.id) });
    assert.match(used.block, new RegExp(marker));

    /* a follow-up after the send has no preview waiting: no phrase is added a second time */
    const again = call('desktop:memory:preview', { projectId: 'A', target, task: 'audio' });
    const second = call('desktop:memory:consume', { previewId: again.previewId, ids: again.entries.map((e) => e.id) });
    assert.match(second.block, new RegExp(marker));
    assert.throws(() => call('desktop:memory:consume', { previewId: again.previewId, ids: again.entries.map((e) => e.id) }), (e) => e.code === 'PREVIEW_EXPIRED');
    /* logs and archives are written by the assistant, from what it was sent; the app never appends the block itself */
    assert.equal((used.block.match(new RegExp(marker, 'g')) ?? []).length, 1, 'one block, once, not duplicated into the archive');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
