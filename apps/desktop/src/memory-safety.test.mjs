// @ts-check
/** DS23–DS25: failed writes must not change live state, blank text must not revive old value, previews must expire. */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createMemoryStore } from './memory-store.mjs';
import { registerMemoryIpc } from './memory-ipc.mjs';
import { selectMemory } from './memory-select.mjs';

const ev = (sender = 1) => ({ sender: { id: sender } });

test('DS23: a failed persist leaves the running state untouched, so memory matches what is on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-fail-'));
  try {
    const store = createMemoryStore({ dataDir: dir });
    /* block the memory directory with a file so mkdir/open fails with ENOTDIR */
    await writeFile(join(dir, 'memory'), 'blocked');
    await assert.rejects(() => store.upsert('me', {
      id: 'm1', scope: 'project', scopeId: 'A', category: 'general', taskKinds: [], key: 'note.1', value: 'old', text: 'new', sourceKind: 'user', enabled: true,
    }, undefined));
    assert.equal(store.list('me', 'project', 'A').length, 0, 'the failed entry is not visible in this process either');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('DS24: clearing the text does not resurrect the old value', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-blank-'));
  try {
    const store = createMemoryStore({ dataDir: dir });
    await store.upsert('me', {
      id: 'm1', scope: 'project', scopeId: 'A', category: 'general', taskKinds: [], key: 'note.1', value: 'old', text: 'note.1: old', sourceKind: 'user', enabled: true,
    }, undefined);
    await assert.rejects(() => store.upsert('me', {
      id: 'm1', scope: 'project', scopeId: 'A', category: 'general', taskKinds: [], key: 'note.1', value: 'old', text: '   ', sourceKind: 'user', enabled: true,
    }, 1), (e) => e.code === 'BLANK_TEXT');
    const reopened = createMemoryStore({ dataDir: dir });
    const result = selectMemory({
      ownerId: 'me', enabled: true, projectId: 'A', task: 'chat', target: 't',
      profileId: '', allowedTargets: { t: { allowed: true } }, override: {}, appliesTo: {}, entries: reopened.snapshot('me').entries,
    });
    assert.equal(result.entries[0].text, 'note.1: old', 'the old text is still intact after a refused blank edit');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('DS25: a preview older than five minutes is refused even when no other preview was created', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-ttl-'));
  try {
    let clock = 1000;
    const api = registerMemoryIpc({ dataDir: dir, fromPage: () => true, now: () => clock, ownerOf: () => 'me' });
    const handlers = new Map();
    api.register((channel, fn) => handlers.set(channel, fn));
    const event = ev();
    const call = (channel, o) => handlers.get(channel)(event, o);
    await call('desktop:memory:set-enabled', { enabled: true });
    const p = call('desktop:memory:preview', { projectId: 'A', target: 't', task: 'chat' });
    clock += 300_001;
    assert.throws(() => call('desktop:memory:consume', { previewId: p.previewId, ids: [] }), (e) => e.code === 'PREVIEW_EXPIRED');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
