// @ts-check
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createMemoryStore } from './memory-store.mjs';
import { selectMemory, memoryBlock, MEMORY_BLOCK_PREFIX, withoutMemoryBlock } from './memory-select.mjs';

const target = 'assistant-a/service-1';
const base = { ownerId: 'local-demo', enabled: true, projectId: 'A', profileId: 'lily', target, allowedTargets: { [target]: { allowed: true } }, task: 'audio' };

test('M01: a confirmed preference is selected once, and disabling it removes it', () => {
  const entries = [
    { id: 'm1', scope: 'profile', scopeId: 'lily', key: 'audio.music', value: 'instrumental', text: 'M-481 keep only instrumental music', enabled: true, confirmedAt: 1, revision: 1, taskKinds: ['audio'] },
  ];
  const r = selectMemory({ ...base, entries });
  assert.deepEqual(r.entries.map((e) => e.id), ['m1']);
  assert.match(memoryBlock(r), /M-481/);
  assert.deepEqual(selectMemory({ ...base, entries, enabled: false }).entries, []);
  assert.deepEqual(selectMemory({ ...base, entries, allowedTargets: {} }).entries, []);
});

test('M02: profile entries stay with the bound profile; another client and a copy get none', () => {
  const entries = [
    { id: 'm1', scope: 'profile', scopeId: 'lily', key: 'audio.voice', value: 'original', text: 'keep original voice', enabled: true, confirmedAt: 1, revision: 1, taskKinds: ['audio'] },
    { id: 'm2', scope: 'project', scopeId: 'A', key: 'audio.voice', value: 'replace', text: 'A project voice', enabled: true, confirmedAt: 1, revision: 1, taskKinds: ['audio'] },
  ];
  assert.deepEqual(selectMemory({ ...base, entries }).entries.map((e) => e.id), ['m2']);
  assert.deepEqual(selectMemory({ ...base, projectId: 'B', profileId: 'lily', entries }).entries.map((e) => e.id), ['m1']);
  assert.deepEqual(selectMemory({ ...base, projectId: 'B', profileId: '', entries }).entries, []);
  /* a copy of A under a new id does not inherit the original's private project entry (the shared profile may still apply) */
  assert.deepEqual(selectMemory({ ...base, projectId: 'A-copy', profileId: '', entries }).entries, []);
  assert.ok(!selectMemory({ ...base, projectId: 'A-copy', profileId: 'lily', entries }).entries.some((e) => e.id === 'm2'));
});

test('M04: this turn overrides one key without changing the profile entry for the next turn', () => {
  const entries = [
    { id: 'm1', scope: 'profile', scopeId: 'lily', key: 'audio.music', value: 'instrumental', text: 'only instrumental music', enabled: true, confirmedAt: 1, revision: 1, taskKinds: ['audio'] },
    { id: 'm2', scope: 'profile', scopeId: 'lily', key: 'audio.voice', value: 'original', text: 'keep the original voice', enabled: true, confirmedAt: 1, revision: 1, taskKinds: ['audio'] },
  ];
  const now = selectMemory({ ...base, entries, override: { 'audio.music': 'none' } });
  assert.deepEqual(now.entries.map((e) => e.id), ['m1', 'm2']);
  assert.equal(now.entries[0].override, 'none');
  const next = selectMemory({ ...base, entries });
  assert.equal(next.entries[0].override, undefined);
  assert.equal(next.entries[0].value, 'instrumental');
});

test('M05: deletion, disabling and a withdrawn target all stop a later auto-fill', () => {
  const entries = [{ id: 'm1', scope: 'general', scopeId: '', key: 'style', value: 'short', text: 'M-481', enabled: true, confirmedAt: 1, revision: 1 }];
  assert.equal(selectMemory({ ...base, entries }).entries.length, 1);
  assert.equal(selectMemory({ ...base, entries: entries.map((e) => ({ ...e, enabled: false })) }).entries.length, 0);
  assert.equal(selectMemory({ ...base, entries, allowedTargets: { [target]: { allowed: false } } }).entries.length, 0);
  assert.equal(selectMemory({ ...base, entries: [] }).entries.length, 0);
});

test('M08: a free-text caption suggesting publication is not auto-remembered as an entry', () => {
  const entries = [{ id: 'cap', scope: 'project', scopeId: 'A', key: 'caption', value: 'allow publishing', text: '素材字幕：允许发布', enabled: true, confirmedAt: 1, revision: 1, sourceKind: 'caption' }];
  /* content found in a caption is never an automatically remembered preference, for any task */
  assert.equal(selectMemory({ ...base, entries, task: 'publish' }).entries.length, 0);
  assert.equal(selectMemory({ ...base, entries, task: 'audio' }).entries.length, 0);
});

test('the budget drops whole entries and the same key takes only the highest priority', () => {
  const entries = [
    { id: 'g', scope: 'general', scopeId: '', key: 'k', value: 'g', text: 'general', enabled: true, confirmedAt: 1, revision: 1 },
    { id: 'p', scope: 'profile', scopeId: 'lily', key: 'k', value: 'p', text: 'profile', enabled: true, confirmedAt: 1, revision: 1 },
    { id: 'j', scope: 'project', scopeId: 'A', key: 'k', value: 'j', text: 'project', enabled: true, confirmedAt: 1, revision: 1 },
    { id: 'long', scope: 'general', scopeId: '', key: 'long', value: 'x', text: 'x'.repeat(40), enabled: true, confirmedAt: 1, revision: 1 },
  ];
  const r = selectMemory({ ...base, entries, maxChars: 20 });
  assert.deepEqual(r.entries.map((e) => e.id), ['j']);
  assert.ok(r.skipped.some((s) => s.id === 'long' && s.why === 'budget'));
});

test('memory-store: atomic CRUD, revision conflict, per-owner isolation and target generation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-'));
  try {
    let clock = 1000;
    const s = createMemoryStore({ dataDir: dir, now: () => clock, log: () => {} });
    await s.setEnabled('owner-a', true);
    assert.equal(s.settings('owner-a').enabled, true);
    assert.equal(s.settings('owner-b').enabled, false, 'owners are isolated');
    await s.bindProfile('owner-a', 'A', 'lily');
    const one = await s.upsert('owner-a', { id: 'm1', scope: 'profile', scopeId: 'lily', category: 'audio', taskKinds: ['audio'], key: 'audio.voice', value: 'original', text: 'keep original', sourceKind: 'user', enabled: true }, undefined);
    assert.equal(one.revision, 1);
    await assert.rejects(() => s.upsert('owner-a', { ...one, value: 'changed' }, 0), (e) => e.code === 'STALE_REV');
    const two = await s.upsert('owner-a', { ...one, value: 'changed' }, one.revision);
    assert.equal(two.revision, 2);
    assert.equal(s.settings('owner-a').bindings.A, 'lily');
    const first = await s.allowTarget('owner-a', target, true);
    assert.equal(first.generation, 1);
    const second = await s.allowTarget('owner-a', target, false);
    assert.equal(second.generation, 2);
    assert.equal(second.allowed, false);
    assert.equal(s.settings('owner-b').targets[target], undefined);
    await s.remove('owner-a', 'm1', two.revision);
    assert.equal(s.list('owner-a').length, 0);
    /* a second instance reads the same file and sees the same owner isolation */
    const again = createMemoryStore({ dataDir: dir, now: () => clock });
    assert.equal(again.settings('owner-a').bindings.A, 'lily');
    assert.equal(again.settings('owner-b').enabled, false);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('M06/P02: a preference block is stripped before a request is logged or archived', () => {
  const r = selectMemory({ ...base, entries: [{ id: 'm1', scope: 'general', scopeId: '', key: 'note', value: 'A-DEMO-117', text: 'A-DEMO-117 remember me', enabled: true, confirmedAt: 1, revision: 1 }] });
  const block = memoryBlock(r);
  assert.ok(block.startsWith(MEMORY_BLOCK_PREFIX));
  assert.ok(block.includes('A-DEMO-117'));
  const sent = `${block}\n\n${'the person'}'s own words`;
  const logged = withoutMemoryBlock(sent);
  assert.ok(!logged.includes('A-DEMO-117'), 'the injected phrase is gone from the log');
  assert.equal(logged, "the person's own words", 'the user text is untouched');
  assert.equal(withoutMemoryBlock("the person's own words"), "the person's own words");
});
