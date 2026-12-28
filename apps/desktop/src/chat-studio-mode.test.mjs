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

test('the home puts the big composer first, then recent project cards with films and length; progress only with review data', () => {
  const home = read('../chat/src/components/HomeChat.tsx');
  assert.match(home, /data-home-recent/);
  assert.match(home, /data-home-project=\{project\.id\}/);
  assert.match(home, /formatDuration\(project\.duration\)/);
  assert.match(home, /const films = filmCountOf\(project\)/);
  assert.match(home, /const review = reviewOf\(project\)/);
  assert.match(home, /review \?/, 'progress is drawn only when reviewOf gives a number');
  assert.doesNotMatch(home, /home\.note/, 'the repeated note line is gone');
  assert.doesNotMatch(home, /approvedOf/, 'missing review data is never shown as 0 of N');
  assert.match(home, /app\.openConversation\(project\.id, null, undefined, said \|\| undefined\)/, 'a card continues that project, keeping the words as a draft, making no new one');
});

test('a line naming an existing project goes to it without creating one; duplicates offer candidates; new words create one', () => {
  const home = read('../chat/src/components/HomeChat.tsx');
  assert.match(home, /resolveTarget\(said, projects \?\? \[\], override\)/);
  assert.match(home, /target\.kind === 'project'/);
  assert.match(home, /await app\.openConversation\(target\.project\.id, null, said\)/);
  assert.match(home, /target\.kind === 'ambiguous'/);
  assert.match(home, /data-home-candidate=\{project\.id\}/);
  assert.match(home, /data-home-target="project"/);
  assert.match(home, /data-home-target="new"/);
  assert.match(home, /refs\.film/);
  assert.match(home, /refs\.time/);
  assert.match(home, /const project = await newProjectFor\(projectNameFrom\(said, t\('home\.untitled'\)\)\)/);
  const target = read('../chat/src/lib/home-target.ts');
  assert.match(target, /export function resolveTarget/);
  assert.match(target, /name\.length >= 2 && said\.includes\(name\)/);
  assert.match(target, /kind: 'ambiguous'/);
});

test('words written before a card or a drop are kept as an editable draft in the project, sent only when the person sends them', () => {
  const home = read('../chat/src/components/HomeChat.tsx');
  assert.match(home, /const draft = said \? `\$\{said\}\\n\\n\$\{t\('home\.materials'\)/);
  assert.match(home, /await app\.openConversation\?\.\(run\.projectId, null, undefined, draft\)/);
  const app = read('../chat/src/App.tsx');
  assert.match(app, /if \(draft\) setPendingDraft\(draft\)/);
  assert.match(app, /if \(pendingDraft == null \|\| !chatRestored \|\| !blank \|\| !composerRef\.current\) return;/);
  assert.match(app, /composerRef\.current\.setText\(pendingDraft\)/);
  assert.match(app, /setPendingDraft\(null\)/);
  assert.doesNotMatch(app, /setText\(pendingDraft\)[^\n]*submitFollowUp/, 'a draft is not submitted by itself');
  const preload = read('../src/preload.cjs');
  assert.match(preload, /\.\.\.\(draft \? \{ draft \} : \{\}\)/);
  const main = read('../src/main.mjs');
  assert.match(main, /typeof draft === 'string' && draft\.trim\(\) \? \{ draft: draft\.slice\(0, 100_000\) \}/);
  const bridge = read('../shell/bridge.ts');
  assert.match(bridge, /openConversation: \(projectId: string, sessionId: string \| null, message\?: string, draft\?: string\)/);
  assert.match(bridge, /select\(request\.sessionId, request\.message, request\.draft\)/);
  const chatBridge = read('../chat/src/app-bridge.ts');
  assert.match(chatBridge, /select: \(sessionId: string \| null, message\?: string, draft\?: string\) => void/);
});

test('imports share one in-flight guard, keep the project and files already imported, and retry only what failed', () => {
  const home = read('../chat/src/components/HomeChat.tsx');
  assert.match(home, /const inFlight = React\.useRef\(false\)/);
  assert.match(home, /if \(!said \|\| inFlight\.current \|\| sessionRef\.current \|\| !app\.openConversation\) return;/);
  assert.match(home, /if \(!files\.length \|\| inFlight\.current\) return;/);
  assert.match(home, /if \(inFlight\.current \|\| sessionRef\.current \|\| !app\.openConversation\) return;/);
  assert.match(home, /let run = sessionRef\.current;/);
  assert.match(home, /if \(item\.status === 'done'\) continue;/, 'already imported files are not uploaded again');
  assert.match(home, /if \(body\.unreadable\) \{ item\.status = 'unreadable'/, 'HTTP 200 with unreadable is not a success');
  assert.match(home, /data-home-import/);
  assert.match(home, /home\.importRetry/);
  assert.match(home, /home\.importReplace/);
  assert.match(home, /home\.importSkip/);
  assert.match(home, /home\.importCancel/);
  assert.match(home, /home\.loadFailed/);
  assert.match(home, /setReload\(\(n\) => n \+ 1\)/, 'a failed project list can be retried');
});

test('with no projects the home does not show a second "new project" button beside the start cards', () => {
  const library = read('../../../packages/bobbyfilm/editor/ui/src/components/ProjectsLibrary.tsx');
  assert.match(library, /barEnd: lib\.projects\.length \|\| lib\.folders\.length \? <NewProjectButton \{\.\.\.ways\} \/> : undefined/);
});
