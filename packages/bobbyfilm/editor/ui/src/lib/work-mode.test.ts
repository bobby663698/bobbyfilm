import assert from 'node:assert/strict';
import test from 'node:test';
import { UI_PREFS_KEY, WORK_MODE_KEY, getWorkMode, parseWorkMode, readWorkMode, setWorkMode, writeWorkMode } from './work-mode.ts';

function memoryStorage(seed: Record<string, string> = {}) {
  const memory = new Map<string, string>(Object.entries(seed));
  return {
    memory,
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
    removeItem: (key: string) => { memory.delete(key); },
  };
}

test('the mode is kept in bobbyfilm.ui.v1 beside other preferences; anything else is studio, and a browser that refuses keeps studio', () => {
  const storage = memoryStorage();
  assert.equal(readWorkMode(storage), 'studio', 'nothing kept yet: the editor, as before the choice');
  writeWorkMode('chat', storage);
  assert.deepEqual(JSON.parse(storage.memory.get(UI_PREFS_KEY)!), { mode: 'chat' });
  assert.equal(storage.memory.has(WORK_MODE_KEY), false, 'the old key is not written any more');
  assert.equal(readWorkMode(storage), 'chat');
  storage.memory.set(UI_PREFS_KEY, JSON.stringify({ mode: 'video', memoryOpen: true }));
  assert.equal(readWorkMode(storage), 'studio', 'a value that names no mode is not trusted');
  assert.equal(parseWorkMode('studio'), 'studio');
  assert.equal(parseWorkMode(undefined), null);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(readWorkMode(broken), 'studio');
  assert.doesNotThrow(() => writeWorkMode('chat', broken));
});

test('an old mode key is moved into bobbyfilm.ui.v1, keeping memoryOpen and the other preferences', () => {
  const storage = memoryStorage({
    [WORK_MODE_KEY]: 'chat',
    [UI_PREFS_KEY]: JSON.stringify({ memoryOpen: true, panelWidth: 320 }),
  });
  assert.equal(readWorkMode(storage), 'chat', 'the old choice is kept');
  assert.deepEqual(JSON.parse(storage.memory.get(UI_PREFS_KEY)!), { memoryOpen: true, panelWidth: 320, mode: 'chat' });
  assert.equal(storage.memory.has(WORK_MODE_KEY), false, 'moved, not duplicated');
  writeWorkMode('studio', storage);
  assert.deepEqual(JSON.parse(storage.memory.get(UI_PREFS_KEY)!), { memoryOpen: true, panelWidth: 320, mode: 'studio' });
});

test('bobbyfilm.ui.v1.mode wins over the old key when both are there', () => {
  const storage = memoryStorage({
    [WORK_MODE_KEY]: 'chat',
    [UI_PREFS_KEY]: JSON.stringify({ mode: 'studio', memoryOpen: false }),
  });
  assert.equal(readWorkMode(storage), 'studio');
});

test('choosing a mode keeps it and tells subscribers once; choosing the one already on does nothing', () => {
  const storage = memoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  setWorkMode('studio');
  assert.equal(getWorkMode(), 'studio');
  setWorkMode('chat');
  assert.equal(getWorkMode(), 'chat');
  assert.deepEqual(JSON.parse(storage.memory.get(UI_PREFS_KEY)!), { mode: 'chat' });
  setWorkMode('chat');
  assert.equal(getWorkMode(), 'chat');
  setWorkMode('studio');
  assert.equal(getWorkMode(), 'studio');
});
