import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('the sidebar top chooses Chat or Studio; the editor is hidden underneath Chat, never taken down', () => {
  const nav = read('../../../packages/bobbyfilm/editor/ui/src/components/DesktopNavigation.tsx');
  assert.match(nav, /data-work-mode-option=\{mode\}/);
  assert.match(nav, /aria-pressed=\{workMode === mode\}/);
  assert.match(nav, /onWorkMode\(mode\)/);
  const frame = read('../../../packages/bobbyfilm/editor/ui/src/shell/ProjectFrame.tsx');
  assert.match(frame, /setHideEditor\(workMode === 'chat'\)/, 'the editor is hidden in Chat, shown in Studio');
  assert.doesNotMatch(frame, /workMode === 'chat'[^\n]*unmount/i);
  const bar = read('../../../packages/bobbyfilm/editor/ui/src/shell/top-bar.tsx');
  assert.match(bar, /workMode=\{workMode\} onWorkMode=\{chooseWorkMode\}/);
  assert.match(bar, /editorHost\?\.panel\?\.setOpen\(true\)/, 'Chat opens the conversation');
});

test('the home puts the big composer first, then recent project cards with when, clips, length and progress; files dropped start a project', () => {
  const home = read('../chat/src/components/HomeChat.tsx');
  assert.match(home, /data-home-recent/);
  assert.match(home, /data-home-project=\{project\.id\}/);
  assert.match(home, /formatDuration\(project\.duration\)/);
  assert.match(home, /approvedOf\(project\)/);
  assert.match(home, /home\.passed/);
  assert.match(home, /projectNameFromFile\(files\[0\]!\.name/);
  assert.match(home, /method: 'PUT', body: file/);
  assert.match(home, /app\.openConversation\(project\.id, null\)/, 'a card continues that project, making no new one');
});

test('with no projects the home does not show a second "new project" button beside the start cards', () => {
  const library = read('../../../packages/bobbyfilm/editor/ui/src/components/ProjectsLibrary.tsx');
  assert.match(library, /barEnd: lib\.projects\.length \|\| lib\.folders\.length \? <NewProjectButton \{\.\.\.ways\} \/> : undefined/);
});
