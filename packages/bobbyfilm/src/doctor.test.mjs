// @ts-check
/** A shipped build whose main process calls a helper method it lacks shows "is not a function" in editor.log, not
 *  necessarily the word "error". The report must still say what broke. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { logTrouble, formatReport } from './doctor.mjs';

test('a missing-method TypeError is kept in the log excerpt', () => {
  const lines = [
    'BobbyFilm Editor · http://127.0.0.1:4747',
    'TypeError: tabs.offSidebar is not a function',
    '    at tellTabs (file:///app.asar/src/main.mjs:413:22)',
  ];
  const trouble = logTrouble(lines.join('\n'));
  assert.ok(trouble.some((line) => /is not a function/.test(line)), 'the missing method appears in the report');
});

test('a report names the broken build and the fix when a startup call is missing', () => {
  const checks = [{ label: 'BobbyFilm', text: '0.5.7 (npm)' }, {
    label: 'Desktop', text: 'a startup call is missing from the shipped code',
    problem: 'tabs.offSidebar is not a function. Install the latest release',
  }];
  const text = formatReport(checks);
  assert.match(text, /tabs\.offSidebar is not a function/);
  assert.match(text, /Install the latest release/);
});
