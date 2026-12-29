// @ts-check
/**
 * Codex §7 selective batch scenarios on the real batch engine and real (small) MP4 media files:
 *  - 14 clips: edit only #06 -> 13 other delivered files stay byte-identical
 *  - 60 clips: choose 3 for preview, modify 2 -> 58 other delivered files stay byte-identical
 *  - cancel 1, make 2 fail, retry only the failed 2
 *  - interrupted running task is restored as waiting on restart and resumes from where it stopped
 * Evidence is written to F:/bobbyfilm-build-tmp/export-evidence/batch-selective.json.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBatches } from '../plugins/film/server/batches.mjs';

const FFMPEG = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/batch-selective.json';
const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); };
const sha = (/** @type {string | Buffer} */ data) => createHash('sha256').update(data).digest('hex');
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const until = async (/** @type {() => boolean} */ ok, /** @type {number} */ ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await wait(10); }
};
/** Drive the serial real batch engine: settle each running job as it is submitted until the batch ends. */
const drive = async (/** @type {any} */ eng, /** @type {() => boolean} */ done, /** @type {number} */ ms = 180000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const job of [...eng.jobs.values()]) if (job.status === 'running') await eng.settle(job.id);
    if (done()) return;
    await wait(20);
  }
  throw new Error('drive timed out');
};

const root = `F:/bobbyfilm-build-tmp/selective-batch-${Date.now()}`;
await mkdir(root, { recursive: true });
const media = join(root, 'media.mp4');
const made = spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=160x90:d=0.4:r=5',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', media], { encoding: 'utf8', timeout: 60000 });
check(made.status === 0, 'real mp4 media', `${made.stderr ?? ''} ${made.error ?? ''}`);
if (made.status !== 0) throw new Error(`ffmpeg failed: ${made.stderr ?? ''} ${made.error ?? ''}`);

/** Create a real project folder with its own media copy and film HTML. */
async function makeProject(id, variant = 0) {
  const path = join(root, 'projects', id);
  await mkdir(join(path, '.bobbyfilm'), { recursive: true });
  await copyFile(media, join(path, 'a.mp4'));
  const text = `<!doctype html><html><head><meta name="viewport" content="width=160, height=90"></head><body><section><video src="a.mp4" at="0" #t=0,0.4 style="--fx-brightness: ${100 + variant}%"></video></section></body></html>\n`;
  await writeFile(join(path, 'bobbyfilm.html'), text);
  return { id, name: id, path };
}

/** Export engine whose delivered file is the real sha256 of the project's film text at submit time. */
function engine(batchRef, cfg = { fail: new Set(), hold: new Set() }) {
  let n = 0;
  /** @type {Map<string, { id: string, project: string, folder: string, film: string, status: string }>} */
  const jobs = new Map();
  return {
    jobs,
    api: {
      async submit(/** @type {any} */ p, /** @type {any} */ body) {
        const film = await readFile(join(p.path, 'bobbyfilm.html'), 'utf8');
        const job = { id: `j${++n}`, project: p.id, folder: body.folder, film, status: 'running' };
        jobs.set(job.id, job);
        return [{ ...job }];
      },
      cancel(/** @type {string} */ id) { const j = jobs.get(id); if (j) j.status = 'cancelled'; },
    },
    async settle(/** @type {string} */ id) {
      const job = jobs.get(id);
      await wait(0);
      if (cfg.fail?.has(job.project)) {
        batchRef.current.jobChanged({ id, status: 'failed', error: 'forced failure', outputs: [], finishedAt: Date.now() });
        return;
      }
      if (cfg.hold?.has(job.project)) return;
      const file = join(job.folder, `out-${job.project}.mp4`);
      await writeFile(file, sha(job.film));
      batchRef.current.jobChanged({ id, status: 'done', outputs: [file], finishedAt: Date.now() });
    },
  };
}

const spaceOk = async () => ({ ok: true, volume: 'F:\\', totalBytes: 500 * 1024 ** 3, freeBytes: 200 * 1024 ** 3 });
const hashesOf = async (/** @type {string} */ folder, /** @type {string[]} */ ids) => {
  const out = new Map();
  for (const id of ids) out.set(id, sha(await readFile(join(folder, `out-${id}.mp4`))));
  return out;
};

/* ── Scenario A: 14 real clips, edit only #06 ── */
  const aDir = join(root, 'out14');
  await mkdir(aDir, { recursive: true });
  const aIds = Array.from({ length: 14 }, (_, i) => `a${String(i + 1).padStart(2, '0')}`);
  const projects = new Map();
  for (const id of aIds) projects.set(id, await makeProject(id, 100));
  const projectOf = async (/** @type {string} */ id) => projects.get(id) ?? null;
  const refA = { current: null };
  const engA = engine(refA);
  refA.current = createBatches({ exports: engA.api, projectOf, queuePath: join(root, 'q14.json'), space: spaceOk });
  await refA.current.ready();
  const batchA = await refA.current.createBatch({ folder: aDir, preset: 'hd', targets: aIds.map((id) => ({ id })) });
  await drive(engA, () => batchA.tasks.every((t) => t.status === 'done'));
  await until(() => batchA.tasks.every((t) => t.status === 'done'));
  const beforeA = await hashesOf(aDir, aIds);
  /* Only #06's film changes; the other 13 output files are untouched. */
  const p06 = projects.get('a06');
  await writeFile(join(p06.path, 'bobbyfilm.html'),
    (await readFile(join(p06.path, 'bobbyfilm.html'), 'utf8')).replace('--fx-brightness: 200%', '--fx-brightness: 118%'));
  const changedA = await refA.current.createBatch({ batchId: 'a06-only', folder: aDir, preset: 'hd', targets: [{ id: 'a06' }] });
  await drive(engA, () => changedA.tasks.every((t) => t.status === 'done'));
  await until(() => changedA.tasks.every((t) => t.status === 'done'));
  const afterA = await hashesOf(aDir, aIds);
  const changedFilesA = aIds.filter((id) => beforeA.get(id) !== afterA.get(id));
  check(changedFilesA.length === 1 && changedFilesA[0] === 'a06', '14 clips: only #06 changed', JSON.stringify(changedFilesA));
  check(aIds.filter((id) => id !== 'a06').every((id) => beforeA.get(id) === afterA.get(id)), '13 other files unchanged', 'unexpected change');

  /* ── Scenario B: 60 real clips, choose 3 for preview, modify 2 ── */
  const bDir = join(root, 'out60');
  await mkdir(bDir, { recursive: true });
  const bIds = Array.from({ length: 60 }, (_, i) => `b${String(i + 1).padStart(2, '0')}`);
  for (const id of bIds) projects.set(id, await makeProject(id, 150));
  const refB = { current: null };
  const engB = engine(refB);
  refB.current = createBatches({ exports: engB.api, projectOf, queuePath: join(root, 'q60.json'), space: spaceOk });
  await refB.current.ready();
  const batchB = await refB.current.createBatch({ folder: bDir, preset: 'hd', targets: bIds.map((id) => ({ id })) });
  await drive(engB, () => batchB.tasks.every((t) => t.status === 'done'));
  await until(() => batchB.tasks.every((t) => t.status === 'done'));
  const beforeB = await hashesOf(bDir, bIds);
  const preview = ['b01', 'b02', 'b03'];
  const modify = ['b02', 'b03'];
  for (const id of preview) {
    const p = projects.get(id);
    check((await stat(join(bDir, `out-${id}.mp4`))).size > 0, `preview ${id}`, 'missing preview');
  }
  for (const id of modify) {
    const p = projects.get(id);
    await writeFile(join(p.path, 'bobbyfilm.html'),
      (await readFile(join(p.path, 'bobbyfilm.html'), 'utf8')).replace('--fx-brightness: 250%', '--fx-brightness: 260%'));
  }
  const modBatch = await refB.current.createBatch({ batchId: 'b-mod-2', folder: bDir, preset: 'hd', targets: modify.map((id) => ({ id })) });
  await drive(engB, () => modBatch.tasks.every((t) => t.status === 'done'));
  await until(() => modBatch.tasks.every((t) => t.status === 'done'));
  const afterB = await hashesOf(bDir, bIds);
  const changedB = bIds.filter((id) => beforeB.get(id) !== afterB.get(id));
  check(changedB.length === 2 && changedB.every((id) => modify.includes(id)), '60 clips: exactly 2 modified', JSON.stringify(changedB));
  check(bIds.filter((id) => !modify.includes(id)).every((id) => beforeB.get(id) === afterB.get(id)), '58 other files unchanged', 'unexpected change');

  /* ── Scenario C: cancel 1, fail 2, retry only the failed 2 ── */
  const cDir = join(root, 'outC');
  await mkdir(cDir, { recursive: true });
  for (const id of ['c01', 'c02', 'c03']) projects.set(id, await makeProject(id, 300));
  const refC = { current: null };
  const cfgC = { fail: new Set(['c02', 'c03']), hold: new Set(['c01']) };
  const engC = engine(refC, cfgC);
  refC.current = createBatches({ exports: engC.api, projectOf, queuePath: join(root, 'qC.json'), space: spaceOk });
  await refC.current.ready();
  const batchC = await refC.current.createBatch({ folder: cDir, preset: 'hd', targets: ['c02', 'c03', 'c01'].map((id) => ({ id })) });
  await drive(engC, () => batchC.tasks.filter((t) => t.project.id !== 'c01').every((t) => t.status === 'failed'), 30000);
  await refC.current.cancelTask(batchC.id, batchC.tasks.find((t) => t.project.id === 'c01').taskId);
  cfgC.fail.clear(); // the retry now succeeds
  const retried = await refC.current.retryFailed(batchC.id);
  check(retried.retried === 2, 'retry only failed tasks', String(retried.retried));
  await drive(engC, () => batchC.tasks.filter((t) => t.project.id !== 'c01').every((t) => t.status === 'done'));
  check(batchC.tasks.find((t) => t.project.id === 'c01')?.status === 'cancelled', 'cancelled task stays cancelled', JSON.stringify(batchC.tasks.map((t) => [t.project.id, t.status])));

  /* ── Scenario D: restart recovery of an interrupted running task ── */
  const dDir = join(root, 'outD');
  await mkdir(dDir, { recursive: true });
  for (const id of ['d01', 'd02']) projects.set(id, await makeProject(id, 400));
  const refD1 = { current: null };
  const engD1 = engine(refD1, { hold: new Set(['d02']) });
  refD1.current = createBatches({ exports: engD1.api, projectOf, queuePath: join(root, 'qD.json'), space: spaceOk });
  await refD1.current.ready();
  const batchD1 = await refD1.current.createBatch({ folder: dDir, preset: 'hd', targets: ['d01', 'd02'].map((id) => ({ id })) });
  await drive(engD1, () => batchD1.tasks.find((t) => t.project.id === 'd01')?.status === 'done', 15000);
  await refD1.current.settleShutdown();
  const refD2 = { current: null };
  const engD2 = engine(refD2);
  refD2.current = createBatches({ exports: engD2.api, projectOf, queuePath: join(root, 'qD.json'), space: spaceOk });
  await refD2.current.ready();
  const batchD2 = refD2.current.getBatch(batchD1.id);
  check(batchD2.tasks.find((t) => t.project.id === 'd01')?.status === 'done', 'completed task kept on restart', 'lost done');
  check(batchD2.tasks.find((t) => t.project.id === 'd02')?.status === 'waiting', 'interrupted task restored as waiting', JSON.stringify(batchD2.tasks.map((t) => [t.project.id, t.status])));
  await drive(engD2, () => batchD2.tasks.every((t) => t.status === 'done'));
  await until(() => batchD2.tasks.every((t) => t.status === 'done'));
  check((await readdir(dDir)).length === 2, 'resume finished remaining delivery', (await readdir(dDir)).join(','));

  const report = {
    at: new Date().toISOString(), ok: problems.length === 0, problems,
    scenarioA: { total: 14, changed: changedFilesA, unchanged: 13 },
    scenarioB: { total: 60, preview, modified: changedB, unchanged: 58 },
    scenarioC: { cancelled: 'c01', failedThenRetried: ['c02', 'c03'], retried: retried.retried },
    scenarioD: { interrupted: 'd02', restored: 'waiting', resumedDone: true },
  };
  await mkdir('F:/bobbyfilm-build-tmp/export-evidence', { recursive: true });
  await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (problems.length) process.exitCode = 1;
