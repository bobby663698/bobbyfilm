import assert from 'node:assert/strict';
import { test } from 'node:test';
import { narrowChatAction } from './narrow-chat.ts';

test('a narrow window hides the inactive conversation once and restores it when wide again', () => {
  assert.equal(narrowChatAction(900, { open: true, autoHidden: false, chatFocused: false }), 'hide');
  assert.equal(narrowChatAction(900, { open: true, autoHidden: true, chatFocused: false }), 'keep');
  assert.equal(narrowChatAction(1280, { open: false, autoHidden: true, chatFocused: false }), 'restore');
});

test('a focused conversation or a manually closed one is not touched', () => {
  assert.equal(narrowChatAction(900, { open: true, autoHidden: false, chatFocused: true }), 'keep');
  assert.equal(narrowChatAction(900, { open: false, autoHidden: false, chatFocused: false }), 'keep');
  assert.equal(narrowChatAction(1280, { open: true, autoHidden: false, chatFocused: false }), 'keep');
  assert.equal(narrowChatAction(0, { open: true, autoHidden: false, chatFocused: false }), 'keep');
});
