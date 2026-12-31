// @ts-check
/* R01 (W08) and R02 (W09) regressions from the V2 handoff. Only synthetic projects and a fake engine. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBatches } from './batches.mjs';
import { filmHtml } from '../lib/film-doc.mjs';

const spaceOk = async () => ({ ok: true, volume: 'C:\\', totalBytes: 500 * 1024 ** 3, freeBytes: 200 * 1024 ** 3 });

async function waitFor(/** @type {() => boolean} */ what, ms = 3000) {
  const until = Date.now() + ms;
  for (;;) {
    if (what()) return;
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function engine(ref) {
  let n = 0;
  /** @type {Map<string, any>} */
  const jobs = new Map();
  const submitted = [];
  return {
    jobs, submitted,
    api: {
      async submit(/** @type {any} */ p, /** @type {any} */ body) {
        const job = { id: `jr${++n}`, project: p.id, folder: body.folder, status: 'running' };
        jobs.set(job.id, job);
        submitted.push({ project: p.id, folder: body.folder });
        return [{ ...job }];
      },
      cancel(/** @type {string} */ id) { const j = jobs.get(id); if (j) j.status = 'cancelled'; },
    },
    async end(/** @type {string} */ id) {
      const job = jobs.get(id);
      assert.ok(job);
      await new Promise((r) => setImmediate(r));
      const file = join(job.folder, `delivery-${job.project}-${id}.mp4`);
      await writeFile(file, `whole delivery of ${job.project}`);
      ref.current.jobChanged({ id, status: 'done', outputs: [file], finishedAt: Date.now() });
      return file;
    },
  };
}

/** A project whose film plays a card page that links a nested stylesheet. */
async function cardProject(root, id) {
  const path = join(root, id);
  await mkdir(join(path, '.bobbyfilm'), { recursive: true });
  await writeFile(join(path, 'bobbyfilm.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [{ clips: [{ id: 'card', src: 'card.html', time: [0, 3] }] }] }));
  await writeFile(join(path, 'card.html'), '<link rel="stylesheet" href="style.css"><p>Demo</p><script>window.film={duration:3,frame(t){}}</script>');
  await writeFile(join(path, 'style.css'), 'p { color: red }');
  return { id, name: `Film ${id}`, path };
}

test('R01/W08: a nested stylesheet change makes the next batch render again, not skip as exists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-r01-'));
  try {
    const project = await cardProject(root, 'p1');
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => (id === project.id ? project : null), queuePath, space: spaceOk });
    ref.current = batches;
    const a = await batches.createBatch({ batchId: 'r01-a', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => Boolean(a.tasks[0].attempt?.jobId));
    await eng.end(a.tasks[0].attempt.jobId);
    await waitFor(() => a.tasks[0].status === 'done');
    const firstFingerprint = a.tasks[0].fingerprint;
    const firstTarget = a.tasks[0].target.path;

    await writeFile(join(project.path, 'style.css'), 'p { color: darkblue }');
    const b = await batches.createBatch({ batchId: 'r01-b', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    assert.notEqual(b.tasks[0].fingerprint, firstFingerprint, 'the nested css change must change the fingerprint');
    await waitFor(() => ['exists', 'running', 'blocked', 'failed'].includes(b.tasks[0].status));
    assert.equal(b.tasks[0].status, 'running', 'the changed film must be submitted, not skipped');
    await waitFor(() => Boolean(b.tasks[0].attempt?.jobId));
    assert.equal(eng.submitted.length, 2, 'the export engine received a second submission');
    assert.ok(await readFile(firstTarget, 'utf8'), 'the old delivery is kept');
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('R02/W09: a cancel intent survives a late file; a file without a receipt stays unverified', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-r02-'));
  try {
    const project = await cardProject(root, 'p1');
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => (id === project.id ? project : null), queuePath, space: spaceOk });
    ref.current = batches;
    const made = await batches.createBatch({ batchId: 'r02-c', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => Boolean(made.tasks[0].attempt?.jobId));
    const pending = join(out, 'pending.mp4');
    batches.jobChanged({ id: made.tasks[0].attempt.jobId, status: 'running', targetPath: pending });
    await batches.cancelTask('r02-c', made.tasks[0].taskId);
    const snapshot = await readFile(queuePath, 'utf8');
    const rebootPath = join(root, 'reboot.json');
    await writeFile(rebootPath, snapshot);
    /* the engine wrote a nonempty text file at the pending path after the cancel was saved */
    await writeFile(pending, 'unrelated-nonvideo-test');
    /** @type {{ current: any }} */
    const ref2 = { current: null };
    const eng2 = engine(ref2);
    const again = createBatches({ exports: eng2.api, projectOf: async (id) => (id === project.id ? project : null), queuePath: rebootPath, space: spaceOk });
    ref2.current = again;
    await again.ready();
    const back = again.getBatch('r02-c').tasks[0];
    assert.equal(back.status, 'cancelled', 'cancel intent wins over a late file');
    assert.equal(eng2.submitted.length, 0, 'a cancelled task is not rendered again');
    assert.equal(await readFile(pending, 'utf8'), 'unrelated-nonvideo-test', 'the late file is kept, not overwritten');

    /* a task with no cancel, no trusted receipt and a file at its pending path: found, to be verified */
    const snap2 = JSON.parse(snapshot);
    const t2 = snap2.batches[0].tasks[0];
    t2.cancelIntent = false;
    t2.targetPath = join(out, 'unverified.mp4');
    await writeFile(t2.targetPath, 'a file with no trustworthy receipt');
    const verifyPath = join(root, 'verify.json');
    await writeFile(verifyPath, JSON.stringify(snap2));
    /** @type {{ current: any }} */
    const ref3 = { current: null };
    const eng3 = engine(ref3);
    const third = createBatches({ exports: eng3.api, projectOf: async (id) => (id === project.id ? project : null), queuePath: verifyPath, space: spaceOk });
    ref3.current = third;
    await third.ready();
    const found = third.getBatch('r02-c').tasks[0];
    assert.equal(found.status, 'unverified', 'a file without a receipt is found but not marked done');
    assert.equal(eng3.submitted.length, 0, 'an unverified file is not re-rendered automatically');

    await batches.settleShutdown();
    await again.settleShutdown();
    await third.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('R03: a delivery already made in another folder is never reused for a different destination', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-r03-'));
  try {
    const project = await cardProject(root, 'p1');
    const outA = join(root, 'outA'), outB = join(root, 'outB');
    await mkdir(outA); await mkdir(outB);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => (id === project.id ? project : null), queuePath, space: spaceOk });
    ref.current = batches;
    const a = await batches.createBatch({ batchId: 'r03-a', folder: outA, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => Boolean(a.tasks[0].attempt?.jobId));
    const firstFile = await eng.end(a.tasks[0].attempt.jobId);
    await waitFor(() => a.tasks[0].status === 'done');
    assert.equal(a.tasks[0].fingerprint, batches.getBatch('r03-a').tasks[0].fingerprint);

    const b = await batches.createBatch({ batchId: 'r03-b', folder: outB, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => ['running', 'exists', 'blocked', 'failed'].includes(b.tasks[0].status));
    assert.equal(b.tasks[0].status, 'running', 'the requested folder must be rendered, not skipped from another folder');
    await waitFor(() => Boolean(b.tasks[0].attempt?.jobId));
    assert.equal(eng.submitted.length, 2, 'the export engine received a submission for the new folder');
    assert.equal(eng.submitted[1].folder, outB);
    const secondFile = await eng.end(b.tasks[0].attempt.jobId);
    await waitFor(() => b.tasks[0].status === 'done');
    assert.equal(secondFile.startsWith(outB), true, 'the second delivery lands in the asked folder');
    assert.equal(firstFile.startsWith(outA), true, 'the first delivery is left untouched');
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('R04: a historical receipt pointing outside the requested folder is never reused, even inside a same-folder batch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-r04-'));
  try {
    const project = await cardProject(root, 'p1');
    const outA = join(root, 'outA'), outC = join(root, 'outC');
    await mkdir(outA); await mkdir(outC);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => (id === project.id ? project : null), queuePath, space: spaceOk });
    ref.current = batches;
    const a = await batches.createBatch({ batchId: 'r04-a', folder: outA, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => Boolean(a.tasks[0].attempt?.jobId));
    const firstFile = await eng.end(a.tasks[0].attempt.jobId);
    await waitFor(() => a.tasks[0].status === 'done');
    await batches.settleShutdown();

    /* Simulate a queue written by an older build: a batch for outC holds an `exists` receipt
       whose target still points into outA. It must not satisfy a new delivery into outC. */
    const saved = JSON.parse(await readFile(queuePath, 'utf8'));
    const poisoned = structuredClone(saved.batches[0]);
    poisoned.id = 'r04-poisoned';
    poisoned.folder = outC;
    poisoned.tasks[0].status = 'exists';
    poisoned.tasks[0].reason = { code: 'already-delivered' };
    poisoned.tasks[0].outputs = [firstFile];
    poisoned.tasks[0].target = { path: firstFile, bytes: Buffer.byteLength(`whole delivery of ${project.id}`),
      sha256: createHash('sha256').update(`whole delivery of ${project.id}`).digest('hex') };
    saved.batches.push(poisoned);
    const poisonedPath = join(root, 'poisoned.json');
    await writeFile(poisonedPath, JSON.stringify(saved));

    /** @type {{ current: any }} */
    const ref2 = { current: null };
    const eng2 = engine(ref2);
    const again = createBatches({ exports: eng2.api, projectOf: async (id) => (id === project.id ? project : null), queuePath: poisonedPath, space: spaceOk });
    ref2.current = again;
    await again.ready();
    const c = await again.createBatch({ batchId: 'r04-c', folder: outC, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => eng2.submitted.length === 1 || ['exists', 'blocked', 'failed'].includes(c.tasks[0].status));
    assert.equal(c.tasks[0].status, 'running', 'a receipt outside outC cannot be reused as a delivery in outC');
    assert.equal(eng2.submitted.length, 1, 'the export engine renders into outC');
    assert.equal(eng2.submitted[0].folder, outC);
    await again.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
