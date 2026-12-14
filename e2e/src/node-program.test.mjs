// What the product runs (Editor's server, the kernel, every plugin's server code and libraries) starts Node programs on
// BobbyFilm's Node (bobbyfilm/node-program), never with fork(): a check of the product's files, so the product's test
// (e2e/), not the kernel's, which knows no plugin (packages/bobbyfilm/scripts/plugin-boundary.test.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';

/* what Editor runs (its server, the plugins' server code and libraries) starts Node programs on BobbyFilm's Node, never
   with child_process.fork() or this process's program: in the installed desktop app Editor runs on Electron, whose
   RunAsNode fuse is off, so fork() is refused ("child_process.fork() is not supported when the runAsNode fuse is
   disabled") and process.execPath is the app itself. 0.5.0's renders and editing-software exports failed so. What only
   the `bobbyfilm` command runs (on Node: its plugin commands, `bobbyfilm editor`'s supervisor, doctor) may use this Node. */
test("Editor's code starts no Node program with fork() or as this process's program", async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join, relative } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const commandOnly = new Set(['packages/bobbyfilm/src/plugin-commands.mjs', 'packages/bobbyfilm/editor/server/main.mjs', 'packages/bobbyfilm/src/doctor.mjs', 'packages/bobbyfilm/src/node-program.mjs']);
  const roots = ['packages/bobbyfilm/src', 'packages/bobbyfilm/editor/server', ...readdirSync(join(repo, 'plugins')).flatMap((p) => [`plugins/${p}/server`, `plugins/${p}/lib`])];
  /** @type {string[]} */
  const found = [];
  const walk = (/** @type {string} */ dir) => {
    let names;
    try { names = readdirSync(join(repo, dir)); } catch { return; }
    for (const name of names) {
      const path = `${dir}/${name}`;
      if (name === 'node_modules' || name === 'dist') continue;
      if (statSync(join(repo, path)).isDirectory()) { walk(path); continue; }
      if (!/\.(mjs|js|cjs|ts)$/.test(name) || /\.test\.|\.d\.ts$/.test(name) || commandOnly.has(path)) continue;
      const text = readFileSync(join(repo, path), 'utf8');
      for (const [i, line] of text.split('\n').entries()) {
        if (/^\s*(\*|\/\/)/.test(line)) continue;
        if (/\bimport\s*\{[^}]*\bfork\b[^}]*\}\s*from\s*['"]node:child_process['"]/.test(line) || /\b(spawn|spawnSync|execFile|execFileSync|fork)\(\s*process\.execPath\b/.test(line)) {
          found.push(`${relative(repo, join(repo, path))}:${i + 1}`);
        }
      }
    }
  };
  for (const root of roots) walk(root);
  assert.deepEqual(found, [], 'start it with nodeProgram() (node-program.mjs), as plugins/film/server/render-process.mjs does');
});
