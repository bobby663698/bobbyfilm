import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { programBin, startPluginPrograms } from './plugin-programs.mjs';

/** A program that serves what it was started with, as JSON, on PORT. */
const SERVES = `import { createServer } from 'node:http';
createServer((req, res) => res.end(JSON.stringify({ project: process.env.BOBBYFILM_PROJECT, plugin: process.env.BOBBYFILM_PLUGIN, run: process.env.BOBBYFILM_RUN, cwd: process.cwd(), path: process.env.PATH.split(${JSON.stringify(process.platform === 'win32' ? ';' : ':')})[0] })))
  .listen(Number(process.env.PORT), process.env.HOST);
`;

const places = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bf-plugin-programs-')));
  const plugin = (name, files, program = 'node server.mjs') => {
    const folder = join(root, name);
    mkdirSync(folder, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
    return { uid: `local/${name}`, source: 'mine', folder, program };
  };
  return { root, plugin, bin: join(root, 'bin'), project: { id: 'p1', path: join(root, 'film') } };
};
const answers = (url) => fetch(url, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
const until = async (what, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await what()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

test('a plugin\'s program: started once for a project with node and bobbyfilm on its PATH, and stopped when told', { skip: process.platform === 'win32' }, async (t) => {
  const { root, plugin, bin, project } = places();
  let allowed = false;
  const programs = startPluginPrograms({ bin, mayRun: () => allowed });
  t.after(() => { programs.close(); rmSync(root, { recursive: true, force: true }); });
  const shots = plugin('shots', { 'server.mjs': SERVES });
  /* not until the person lets it */
  await assert.rejects(programs.ensure(shots, project), (e) => e.status === 403);
  assert.equal(programs.count, 0);
  allowed = true;
  const url = await programs.ensure(shots, project);
  assert.match(url, /^http:\/\/localhost:\d+\/$/);
  assert.deepEqual(await (await fetch(url)).json(), { project: project.path, plugin: shots.folder, run: `'${join(bin, 'bobbyfilm')}'`, cwd: shots.folder, path: bin });
  /* asked again, the one that runs; another project gets its own */
  assert.equal(await programs.ensure(shots, project), url);
  const other = await programs.ensure(shots, { id: 'p2', path: join(root, 'other') });
  assert.notEqual(other, url);
  assert.equal(programs.count, 2);
  /* node and bobbyfilm there are files that run */
  assert.ok(statSync(join(bin, 'node')).mode & 0o100);
  assert.match(readFileSync(join(bin, 'bobbyfilm'), 'utf8'), /bin\/bobbyfilm\.mjs' "\$@"\n$/);
  /* turned off, or no longer let run: all of it stops */
  programs.stop(shots.uid);
  assert.equal(programs.count, 0);
  assert.ok(await until(async () => !(await answers(url)) && !(await answers(other))), 'both stopped');
});

test('a plugin\'s program that does not start says why', { skip: process.platform === 'win32' }, async (t) => {
  const { root, plugin, bin, project } = places();
  const programs = startPluginPrograms({ bin, mayRun: () => true, readyMs: 1500 });
  t.after(() => { programs.close(); rmSync(root, { recursive: true, force: true }); });
  /* one that ends: its status and what it printed */
  await assert.rejects(programs.ensure(plugin('ends', { 'server.mjs': 'console.error("no config"); process.exit(3);' }), project),
    (e) => e.status === 502 && /did not start: it stopped \(status 3\)\.\nno config/.test(e.message));
  /* one that never serves on its port is stopped */
  await assert.rejects(programs.ensure(plugin('deaf', { 'server.mjs': 'setInterval(() => {}, 1000);' }), project),
    (e) => e.status === 502 && /nothing answered on its port/.test(e.message));
  assert.equal(programs.count, 0);
});

test('node and bobbyfilm for a program: this Node, as Node when it is Electron', () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-program-bin-'));
  const posix = programBin(join(root, 'a'), { node: '/App/Helper', cli: '/App/bin/bobbyfilm.mjs', electron: true, platform: 'darwin' });
  assert.equal(readFileSync(join(posix, 'node'), 'utf8').split('\n').at(-2), `ELECTRON_RUN_AS_NODE=1 exec '/App/Helper' "$@"`);
  assert.equal(readFileSync(join(posix, 'bobbyfilm'), 'utf8').split('\n').at(-2), `ELECTRON_RUN_AS_NODE=1 exec '/App/Helper' '/App/bin/bobbyfilm.mjs' "$@"`);
  const win = programBin(join(root, 'b'), { node: 'C:\\App\\node.exe', cli: 'C:\\App\\bin\\bobbyfilm.mjs', electron: false, platform: 'win32' });
  assert.equal(readFileSync(join(win, 'bobbyfilm.cmd'), 'utf8'), '@echo off\r\n"C:\\App\\node.exe" "C:\\App\\bin\\bobbyfilm.mjs" %*\r\n');
  rmSync(root, { recursive: true, force: true });
});

test('a program behind an element is told where its pages are told things, with a token of its run that stands for it alone', { skip: process.platform === 'win32' }, async (t) => {
  const { root, plugin, bin, project } = places();
  const programs = startPluginPrograms({ bin, mayRun: () => true, events: 'http://127.0.0.1:9/api/plugin-events' });
  t.after(() => { programs.close(); rmSync(root, { recursive: true, force: true }); });
  const TELLS = `import { createServer } from 'node:http';
createServer((req, res) => res.end(JSON.stringify({ events: process.env.BOBBYFILM_EVENTS, token: process.env.BOBBYFILM_EVENTS_TOKEN })))
  .listen(Number(process.env.PORT), process.env.HOST);
`;
  const grade = plugin('grade', { 'server.mjs': TELLS });
  const url = await programs.ensure(grade, project);
  const { events, token } = await (await fetch(url)).json();
  assert.equal(events, 'http://127.0.0.1:9/api/plugin-events');
  assert.match(token, /^[0-9a-f]{48}$/);
  assert.deepEqual(programs.told(token), { uid: 'local/grade', project });
  assert.equal(programs.told('0'.repeat(48)), null);
  assert.equal(programs.told(undefined), null);
  /* stopped, its token stands for nothing */
  programs.stop('local/grade');
  assert.ok(await until(async () => programs.told(token) === null));
});

test('what a plugin\'s program runs is said first, so that it can be traced back to', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-runner-'));
  const runner = fileURLToPath(new URL('./plugin-program-run.mjs', import.meta.url));
  /* a program that says nothing of its own: what is said is the command */
  const out = await new Promise((done) => {
    const child = spawn(process.execPath, [runner, `${process.execPath} -e process.exit(0)`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { text += d; });
    child.on('close', () => done(text));
  });
  assert.match(out, /\[plugin\] running:/, 'the command is said');
  assert.match(out, /process\.exit\(0\)/, 'the command said is the one that was run');
});
