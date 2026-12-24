/** CUT20: a failed publish-page re-render must not trash or leave missing the existing same-name video. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import filmServer from '../server.mjs';

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

test('POST community/render restores the existing same-name video after the new render fails', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-render-safety-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const projectPath = join(root, 'My Film');
  mkdirSync(projectPath);
  const name = 'My Film';
  const oldRender = join(projectPath, `${name}.mp4`);
  const content = 'PREVIOUS DELIVERED RENDER';
  writeFileSync(oldRender, content);
  /* a broken film document makes the queued render fail before producing a new file */
  writeFileSync(join(projectPath, 'bobbyfilm.html'), '<html><body>not a film</body></html>');

  const events = [];
  const editor = {
    HttpError,
    project: async () => ({ id: 'p1', path: projectPath, name }),
    readJson: async () => ({}),
    emit: (_at, event) => events.push(event),
    translator: () => (x) => x,
    folderOf: () => root,
    exportsRoot: () => join(root, 'exports'),
    home: () => root,
    trash: async () => {},
    reveal: () => {},
  };
  const routes = filmServer(editor);
  const handler = routes['POST /projects/:project/community/render'];
  assert.ok(handler, 'the publish page render route exists');
  await handler({ params: { project: 'p1' }, req: {} });
  const until = Date.now() + 30_000;
  while (Date.now() < until && !events.some((e) => e?.type === 'export' && (e.job?.status === 'failed' || e.job?.status === 'done'))) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(events.some((e) => e?.type === 'export' && e.job?.status === 'failed'), 'the broken render fails');
  assert.equal(existsSync(oldRender), true, 'the previous render must be restored, not trashed');
  assert.equal(readFileSync(oldRender, 'utf8'), content);
});
