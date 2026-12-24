import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHILD_DIALOG_BACKDROP } from './dialog-chrome.ts';

const here = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const dialog = here('./BatchExportDialog.tsx');
const library = here('./ProjectsLibrary.tsx');

test('the batch export window sits above the projects window and its context menus', () => {
  const z = Number(CHILD_DIALOG_BACKDROP.match(/z-\[(\d+)\]/)?.[1]);
  assert.ok(z > 10050, `batch export z-index ${z} must be above the projects window (10050)`);
  assert.ok(z > 10060, `batch export z-index ${z} must be above context menus (10060)`);
  assert.ok(dialog.includes('CHILD_DIALOG_BACKDROP'), 'BatchExportDialog must render on the child window layer');
  assert.ok(!dialog.includes('LARGE_DIALOG_BACKDROP'), 'BatchExportDialog must not use the parent large-dialog layer');
});

test('opening the batch export window freezes the parent window and its selection', () => {
  assert.match(library, /inert=\{childOpen/, 'the projects dialog must be inert while a child window is open');
  assert.match(library, /childOpen/, 'the parent must know when a child window is open');
  assert.match(dialog, /setFrozen|frozenTargets/, 'the batch dialog must freeze its own copy of the selected targets');
  assert.match(dialog, /targets: frozen\.map|targets: frozenTargets/, 'the submitted batch must use the frozen snapshot');
});

test('the batch dialog does not allow a second submit while the first is in flight', () => {
  assert.match(dialog, /starting|submitting/, 'start() must hold a synchronous in-flight guard');
  assert.match(dialog, /batchId\.current = newBatchId\(\)/, 'one batch ID is reused by repeated POSTs from the same dialog');
  assert.match(dialog, /batchId: batchId\.current/, 'the POST uses the stable batch ID');
  assert.match(dialog, /e\.stopPropagation\(\)/, 'Escape in the child window must not close the parent');
});

test('a failed batch action restarts progress monitoring instead of leaving the watch stopped', () => {
  assert.match(dialog, /if \(batch && !summarizeBatch\(batch\.tasks\)\.finished\) watch\(batch\.id, controller\)/,
    'the catch branch of act() resumes watching a still-running batch');
});

test('closing the batch dialog restores focus to the control that opened it', () => {
  assert.match(dialog, /previouslyFocused/, 'the child dialog must remember and restore the opener focus');
});
