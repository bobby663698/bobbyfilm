// @ts-check
/**
 * Installed-app verification of Codex §5 商品研究及贴图: real local image scan, real pixel colour measurement,
 * byte-hash dedupe, spoken-time insertion, replacement, hiding and exact undo snapshot.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/product-research-installed.json';
const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); };

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed candidate Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');

const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${EDITOR}${path}`, {
        method,
        headers: { 'x-editor-key': key, connection: 'close', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data };
    } catch (e) {
      const code = String(/** @type {any} */ (e)?.cause?.code ?? /** @type {any} */ (e)?.message ?? e);
      if (attempt === 1 || !/ECONNRESET|fetch failed|socket hang up/i.test(code)) throw e;
    }
  }
};
const ffmpeg = (...args) => {
  const run = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: 120000 });
  if (run.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}: ${run.stderr?.trim().split(/\r?\n/).at(-1)}`);
};

const projects = (await api('/api/projects')).data.projects ?? [];
let project = projects.find((p) => p.name === '商品研究与贴图');
if (!project) {
  const made = await api('/api/projects', { name: '商品研究与贴图' });
  project = made.data.project ?? made.data;
}
const pid = project.id, root = project.path;
await mkdir(join(root, 'assets'), { recursive: true });
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x502010:s=160x90:d=1', '-frames:v', '1', join(root, 'assets', 'Lady_Dior_本件.png'));
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x202020:s=160x90:d=1', '-frames:v', '1', join(root, 'assets', 'Lady_Dior_同款.png'));
copyFileSync(join(root, 'assets', 'Lady_Dior_本件.png'), join(root, 'assets', 'Lady_Dior_本件_copy.png'));
ffmpeg('-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x101010:s=160x90:d=3:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'base.mp4'));

const filmApi = `/api/plugins/film/projects/${encodeURIComponent(pid)}`;
const filmPath = join(root, 'bobbyfilm.html');
await rm(filmPath, { force: true });
await api(`${filmApi}/film`, {});
const started = await api(`${filmApi}/edit`, {
  base: null,
  ops: [{ op: 'insert', clip: { id: 'v', src: 'assets/base.mp4', at: 0, time: [0, 3] }, track: { insert: 0 } }],
});
check(started.status === 200 && typeof started.data?.rev === 'string', 'film built', JSON.stringify(started.data).slice(0, 250));
let rev = started.data?.rev ?? null;
const call = async (path, body) => {
  const r = await api(`${filmApi}${path}`, { ...body, base: body?.base === undefined ? rev : body.base });
  if (typeof r.data?.rev === 'string') rev = r.data.rev;
  return r;
};

const scan = await call('/product-research', {
  relations:{'assets/Lady_Dior_本件.png':'this_item','assets/Lady_Dior_同款.png':'same_model_other'},
  action: 'scan',
  transcript: '这是一款 Lady Dior 中号包，先看本件实拍，再看同款对比',
  cues: [{ start: 1.5, end: 3, text: '这是一款 Lady Dior 中号包' }],
  duration: 3,
});
check(scan.status === 200 && scan.data.ok, 'real product scan HTTP', JSON.stringify(scan.data).slice(0, 300));
check(scan.data.candidates?.length === 2 && scan.data.rejected?.length === 1, 'byte-hash dedupe', JSON.stringify({ n: scan.data.candidates?.length, rej: scan.data.rejected?.length }));
const exact = (scan.data.candidates ?? []).find((c) => c.kind === 'this_item');
const other = (scan.data.candidates ?? []).find((c) => c.kind === 'same_model_other');
check(Boolean(exact) && exact.brand === 'Dior' && exact.mayRepresentThisItem === true, 'brand + this_item from real file', JSON.stringify(exact));
check(exact?.color?.luma > 0 && exact?.color?.label === '棕/金色调', 'real pixel colour measured', JSON.stringify(exact?.color));
check(Boolean(other) && other.mayRepresentThisItem === false && other.review === true, 'same-model stays pending', JSON.stringify(other));
check(exact?.insertAt !== null, 'spoken-time location', JSON.stringify({ at: exact?.insertAt, keyword: exact?.matchedKeyword }));

const before = await readFile(filmPath, 'utf8');
const ins = await call('/product-research', { action: 'insert', file: exact.file, at: exact.insertAt, kind: exact.kind, label: exact.label, id: 'prod-1' });
check(ins.status === 200 && ins.data.ok, 'insert product overlay HTTP', JSON.stringify(ins.data).slice(0, 300));
check(ins.data.undo?.text === before, 'undo snapshot exact', 'undo mismatch');
const afterIns = await readFile(filmPath, 'utf8');
check(afterIns.includes('id="prod-1"') && afterIns.includes('data-bobbyfilm-product'), 'product overlay persisted with provenance', 'missing overlay');

const rep = await call('/product-research', { action: 'replace', clipId: 'prod-1', file: other.file });
check(rep.status === 200 && rep.data.ok, 'replace product HTTP', JSON.stringify(rep.data).slice(0, 250));
check((await readFile(filmPath, 'utf8')).includes('Lady_Dior_同款.png'), 'replaced src persisted', 'src not replaced');

const hid = await call('/product-research', { action: 'hide', clipId: 'prod-1' });
check(hid.status === 200 && hid.data.ok, 'hide product HTTP', JSON.stringify(hid.data).slice(0, 250));
check(!(await readFile(filmPath, 'utf8')).includes('id="prod-1"'), 'hidden clip removed', 'clip still present');

const report = {
  at: new Date().toISOString(), ok: problems.length === 0, problems,
  scan: { candidates: scan.data.candidates, rejected: scan.data.rejected, guards: scan.data.guards },
  insert: { ok: ins.data.ok, at: exact?.insertAt, undoMatches: ins.data.undo?.text === before },
  replace: { ok: rep.data.ok, file: other?.file },
  hide: { ok: hid.data.ok },
};
await mkdir('F:/bobbyfilm-build-tmp/export-evidence', { recursive: true });
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (problems.length) process.exitCode = 1;
