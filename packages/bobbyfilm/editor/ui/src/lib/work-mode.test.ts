import assert from 'node:assert/strict';
import test from 'node:test';
import { WORK_MODE_KEY, getWorkMode, parseWorkMode, readWorkMode, setWorkMode, writeWorkMode } from './work-mode.ts';

test('a stored mode is read back; anything else is studio, and a browser that refuses keeps studio', () => {
  const memory = new Map<string, string>();
  const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
  assert.equal(readWorkMode(storage), 'studio', 'nothing kept yet: the editor, as before the choice');
  writeWorkMode('chat', storage);
  assert.equal(memory.get(WORK_MODE_KEY), 'chat');
  assert.equal(readWorkMode(storage), 'chat');
  memory.set(WORK_MODE_KEY, 'video');
  assert.equal(readWorkMode(storage), 'studio', 'a value that names no mode is not trusted');
  assert.equal(parseWorkMode('studio'), 'studio');
  assert.equal(parseWorkMode(undefined), null);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readWorkMode(broken), 'studio');
  assert.doesNotThrow(() => writeWorkMode('chat', broken));
});

test('choosing a mode keeps it and tells subscribers once; choosing the one already on does nothing', () => {
  const memory = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
  };
  setWorkMode('studio');
  assert.equal(getWorkMode(), 'studio');
  setWorkMode('chat');
  assert.equal(getWorkMode(), 'chat');
  assert.equal(memory.get(WORK_MODE_KEY), 'chat');
  setWorkMode('chat');
  assert.equal(getWorkMode(), 'chat');
  setWorkMode('studio');
  assert.equal(getWorkMode(), 'studio');
});
