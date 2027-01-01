// @ts-check
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { test } from 'node:test';
import { createBatches, estimateDelivery } from './batches.mjs';

/** A project on disk: its film (a 10 second clip of a file that is there) and its settings. */
async function project(root, id, { fps, film = '<section><video src="a.mp4" at="0" time="0,10"></video></section>' } = {}) {
  const path = join(root, id);
  await mkdir(join(path, '.bobbyfilm'), { recursive: true });
  await writeFile(join(path, 'a.mp4'), `footage ${id}`);
  await writeFile(join(path, 'bobbyfilm.html'), film);
  if (fps !== undefined) await writeFile(join(path, '.bobbyfilm', 'settings.json'), JSON.stringify({ fps }));
  return { id, name: `Film ${id}`, path };
}

/** An export engine that does what the test tells it: remembers jobs, and ends one when `end` is called. */
function engine(batchesRef) {
  let n = 0;
  /** @type {Map<string, { id: string, project: any, folder: string, ask: any, status: string }>} */
  const jobs = new Map();
  const submitted = [];
  return {
    jobs, submitted,
    api: {
      async submit(/** @type {any} */ p, /** @type {any} */ body, /** @type {any} */ _more, opts = {}) {
        const job = { id: `j${++n}`, project: p.id, folder: body.folder, ask: body.jobs[0], status: 'running' };
        jobs.set(job.id, job);
        submitted.push({ project: p.id, ...body });
        /* a copy, as the real engine returns: the engine's own job keeps changing */
        return [{ ...job }];
      },
      cancel(/** @type {string} */ id) {
        const job = jobs.get(id);
        if (job) job.status = 'cancelled';
      },
    },
    /** End a job as the engine would: write its file for done, then tell the batch. */
    async end(/** @type {string} */ id, outcome = 'done', extra = {}) {
      const job = jobs.get(id);
      assert.ok(job, `no job ${id}`);
      /* let the batch register this job before its end is told, as a real render (seconds later) would */
      await new Promise((r) => setImmediate(r));
      job.status = outcome;
      if (outcome === 'done') {
        const file = join(job.folder, `out-${job.project}-${id}.mp4`);
        await writeFile(file, `delivery of ${job.project}`);
        batchesRef.current.jobChanged({ id, status: 'done', outputs: [file], finishedAt: Date.now(), ...extra });
      } else if (outcome === 'failed') {
        batchesRef.current.jobChanged({ id, status: 'failed', error: 'boom', outputs: [], finishedAt: Date.now(), ...extra });
      } else {
        batchesRef.current.jobChanged({ id, status: 'cancelled', outputs: [], finishedAt: Date.now(), ...extra });
      }
      return job;
    },
  };
}

async function waitFor(/** @type {() => boolean | Promise<boolean>} */ what, ms = 3000) {
  const until = Date.now() + ms;
  for (;;) {
    if (await what()) return;
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const spaceOk = async () => ({ ok: true, volume: 'C:\\', totalBytes: 500 * 1024 ** 3, freeBytes: 200 * 1024 ** 3 });

test('a batch is saved whole before it starts; the same id returns the same batch, other contents conflict', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1'), await project(root, 'p2'), await project(root, 'p3')];
    const out = join(root, 'out');
    await mkdir(out);
    const ref = { current: /** @type {any} */ (null) };
    const eng = engine(ref);
    const batches = createBatches({
      exports: eng.api,
      projectOf: async (id) => projects.find((p) => p.id === id) ?? null,
      queuePath: join(root, 'userdata', 'exports-queue.json'),
      space: spaceOk,
    });
    ref.current = batches;
    const made = await batches.createBatch({ batchId: 'batch-a', folder: out, preset: 'hd', targets: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] });
    assert.equal(made.tasks.length, 3);
    const saved = JSON.parse(await readFile(join(root, 'userdata', 'exports-queue.json'), 'utf8'));
    assert.equal(saved.batches.length, 1);
    assert.equal(saved.batches[0].tasks.length, 3);
    assert.ok(saved.batches[0].tasks.every((/** @type {any} */ t) => t.status === 'waiting' || t.status === 'running'));
    /* the same request again returns the saved batch, task ids included */
    const again = await batches.createBatch({ batchId: 'batch-a', folder: out, preset: 'hd', targets: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] });
    assert.deepEqual(again.tasks.map((t) => t.taskId), made.tasks.map((t) => t.taskId));
    /* the same id with other contents is a conflict */
    await assert.rejects(() => batches.createBatch({ batchId: 'batch-a', folder: out, preset: 'sd', targets: [{ id: 'p1' }] }), (e) => e.status === 409 && e.code === 'batch-conflict');
    /* only one export was handed to the engine at a time */
    await waitFor(() => eng.jobs.size === 1);
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('tasks run one at a time to done; the queue survives a restart and picks up where it stopped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1'), await project(root, 'p2'), await project(root, 'p3')];
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    let eng = engine(ref);
    let batches = createBatches({ exports: eng.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref.current = batches;
    const made = await batches.createBatch({ batchId: 'b1', folder: out, preset: 'hd', targets: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] });
    await waitFor(() => eng.jobs.size === 1);
    const first = [...eng.jobs.values()][0];
    /* the first finishes; the second starts by itself */
    await eng.end(first.id);
    await waitFor(() => eng.jobs.size === 2);
    /* the app stops while the second runs: it goes back to waiting in the file, not cancelled */
    await batches.settleShutdown();
    const saved = JSON.parse(await readFile(queuePath, 'utf8'));
    assert.deepEqual(saved.batches[0].tasks.map((/** @type {any} */ t) => t.status), ['done', 'waiting', 'waiting']);
    /* a new launch: the second is submitted again, the first is not made again, the third follows */
    /** @type {{ current: any }} */
    const ref2 = { current: null };
    const eng2 = engine(ref2);
    const again = createBatches({ exports: eng2.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref2.current = again;
    await again.ready();
    await waitFor(() => eng2.jobs.size === 1);
    assert.equal(eng2.submitted[0].project, 'p2');
    await eng2.end([...eng2.jobs.values()][0].id);
    await waitFor(() => eng2.jobs.size === 2);
    assert.equal(eng2.submitted[1].project, 'p3');
    await eng2.end([...eng2.jobs.values()][1].id);
    await waitFor(() => again.getBatch('b1').tasks.every((t) => t.status === 'done'), 3000).catch((e) => {
      console.error('DEBUG b1', JSON.stringify(again.getBatch('b1').tasks.map((t) => [t.status, t.error, t.reason, t.attempt])));
      throw e;
    });
    assert.equal(eng2.submitted.length, 2);
    const done = again.getBatch('b1').tasks;
    for (const t of done) {
      assert.ok(t.target?.sha256 && t.target.bytes > 0, 'the delivery digest is recorded');
      assert.ok(existsSync(t.target.path));
    }
    assert.ok((await stat(done[0].target.path)).size > 0);
    await again.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('a file written before a crash is accepted only with a trusted receipt; without one it waits to be verified', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1')];
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref.current = batches;
    await batches.createBatch({ batchId: 'b-crash', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => eng.jobs.size === 1);
    /* the engine wrote the delivery and the app died before the task's end was saved */
    await batches.settleShutdown();
    const queue = JSON.parse(await readFile(queuePath, 'utf8'));
    const task = queue.batches[0].tasks[0];
    task.status = 'running';
    const file = join(out, 'finished-before-crash.mp4');
    await writeFile(file, 'a whole finished delivery');
    const sha = await (await import('node:crypto')).createHash('sha256').update('a whole finished delivery').digest('hex');
    /* group 1: a trusted receipt from this very attempt (task id, fingerprint, target path, digest) */
    task.attempt = null;
    task.attempts = [{ attemptId: 'a-x', jobId: 'j9', startedAt: Date.now() - 5000, endedAt: Date.now(), outcome: 'done', taskId: task.taskId, fingerprint: task.fingerprint, targetPath: file, sha256: sha, bytes: 25 }];
    task.targetPath = file;
    await writeFile(queuePath, JSON.stringify(queue));
    /** @type {{ current: any }} */
    const ref2 = { current: null };
    const eng2 = engine(ref2);
    const again = createBatches({ exports: eng2.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref2.current = again;
    await again.ready();
    await new Promise((r) => setTimeout(r, 50));
    const back = again.getBatch('b-crash').tasks[0];
    assert.equal(back.status, 'done');
    assert.equal(back.target?.path, file);
    assert.equal(eng2.submitted.length, 0, 'nothing was rendered again');
    await again.settleShutdown();

    /* group 2: a plausible file with no receipt is found, kept, and not marked done or re-rendered */
    const queue2 = JSON.parse(await readFile(queuePath, 'utf8'));
    const task2 = queue2.batches[0].tasks[0];
    task2.status = 'waiting';
    task2.attempts = [];
    task2.target = null;
    const file2 = join(out, 'unverified-file.mp4');
    await writeFile(file2, 'another plausible file');
    task2.targetPath = file2;
    const queuePath2 = join(root, 'userdata', 'exports-queue-2.json');
    await writeFile(queuePath2, JSON.stringify(queue2));
    /** @type {{ current: any }} */
    const ref3 = { current: null };
    const eng3 = engine(ref3);
    const third = createBatches({ exports: eng3.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath: queuePath2, space: spaceOk });
    ref3.current = third;
    await third.ready();
    await new Promise((r) => setTimeout(r, 50));
    const found = third.getBatch('b-crash').tasks[0];
    assert.equal(found.status, 'unverified');
    assert.ok(found.reason?.code === 'found-file-unverified');
    assert.equal(eng3.submitted.length, 0, 'no trusted receipt: the file is not rendered over');
    assert.equal(await readFile(file2, 'utf8'), 'another plausible file', 'the found file is kept');
    await third.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('cancel is saved before the engine stops, never comes back, and a retry only picks failed tasks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1'), await project(root, 'p2'), await project(root, 'p3')];
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref.current = batches;
    const made = await batches.createBatch({ batchId: 'b2', folder: out, preset: 'hd', targets: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] });
    await waitFor(() => eng.jobs.size === 1);
    const j1 = [...eng.jobs.values()][0];
    /* p1 runs to done */
    await eng.end(j1.id);
    await waitFor(() => eng.jobs.size === 2);
    /* p2 is cancelled while running */
    const j2 = [...eng.jobs.values()][1];
    const cancelling = batches.cancelTask('b2', made.tasks[1].taskId);
    await waitFor(async () => JSON.parse(await readFile(queuePath, 'utf8')).batches[0].tasks[1].cancelIntent === true);
    eng.api.cancel(j2.id);
    await cancelling;
    await eng.end(j2.id, 'cancelled', { stoppedBy: 'user' });
    await waitFor(() => eng.jobs.size === 3);
    /* p3 fails */
    const j3 = [...eng.jobs.values()][2];
    await eng.end(j3.id, 'failed');
    await waitFor(() => batches.getBatch('b2').tasks[2].status === 'failed');
    assert.deepEqual(batches.getBatch('b2').tasks.map((t) => t.status), ['done', 'cancelled', 'failed']);
    assert.equal(batches.getBatch('b2').tasks[2].error, 'boom');
    /* retry only the failed one */
    const retried = await batches.retryFailed('b2');
    assert.equal(retried.retried, 1);
    await waitFor(() => eng.jobs.size === 4);
    const j4 = [...eng.jobs.values()][3];
    assert.equal(eng.submitted[3].project, 'p3');
    await eng.end(j4.id);
    await waitFor(() => batches.getBatch('b2').tasks[2].status === 'done');
    assert.deepEqual(batches.getBatch('b2').tasks.map((t) => t.status), ['done', 'cancelled', 'done']);
    /* restart: the cancelled one does not revive */
    await batches.settleShutdown();
    /** @type {{ current: any }} */
    const ref2 = { current: null };
    const eng2 = engine(ref2);
    const again = createBatches({ exports: eng2.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref2.current = again;
    await again.ready();
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(again.getBatch('b2').tasks.map((t) => t.status), ['done', 'cancelled', 'done']);
    assert.equal(eng2.submitted.length, 0);
    await again.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('after restarting a mixed batch, retry submits exactly two failures and never the cancellation or delivery', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bf-mixed-retry-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const projects = await Promise.all(['keep','stop','fail1','fail2'].map(id => project(root,id)));
  const out = join(root,'out');
  await mkdir(out);
  const queuePath = join(root,'userdata','exports-queue.json');
  function open() {
    const ref = /** @type {{ current: any }} */ ({current:null});
    const eng = engine(ref);
    const service = createBatches({ exports:eng.api, projectOf:async id=>projects.find(p=>p.id===id) ?? null, queuePath, space:spaceOk });
    ref.current=service;
    return {eng,service};
  }
  const first=open();
  const batch=await first.service.createBatch({batchId:'two-failures',folder:out,preset:'hd',targets:projects.map(({id})=>({id}))});
  await waitFor(()=>first.eng.jobs.size===1);
  await first.service.cancelTask('two-failures',batch.tasks[1].taskId);
  await first.eng.end('j1');
  await waitFor(()=>first.eng.jobs.size===2);
  await first.eng.end('j2','failed');
  await waitFor(()=>first.eng.jobs.size===3);
  await first.eng.end('j3','failed');
  await waitFor(()=>batch.tasks[3].status==='failed');
  const kept=batch.tasks[0].target.path;
  const stamp=(await stat(kept,{bigint:true})).mtimeNs;
  await first.service.settleShutdown();
  const next=open();
  await next.service.ready();
  const states=()=>next.service.getBatch('two-failures').tasks.map(t=>t.status);
  assert.deepEqual(states(),['done','cancelled','failed','failed']);
  assert.equal(next.eng.submitted.length,0);
  assert.equal((await next.service.retryFailed('two-failures')).retried,2);
  await waitFor(()=>next.eng.jobs.size===1);
  await next.eng.end('j1');
  await waitFor(()=>next.eng.jobs.size===2);
  await next.eng.end('j2');
  await waitFor(()=>states()[3]==='done');
  assert.deepEqual(next.eng.submitted.map(j=>j.project),['fail1','fail2']);
  assert.deepEqual(states(),['done','cancelled','done','done']);
  assert.equal((await stat(kept,{bigint:true})).mtimeNs,stamp);
  assert.equal((await next.service.retryFailed('two-failures')).retried,0);
  await next.service.settleShutdown();
});

test('the same content again is skipped when its delivery is whole, and made again when it changed or vanished', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1', { fps: 29.97 }), await project(root, 'p2')];
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: spaceOk });
    ref.current = batches;
    const first = await batches.createBatch({ batchId: 'b3', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    assert.equal(first.tasks[0].ask.fps, 29.97, 'the project\'s rational frame rate is used, not 30');
    await waitFor(() => eng.jobs.size === 1);
    await eng.end([...eng.jobs.values()][0].id);
    await waitFor(() => batches.getBatch('b3').tasks[0].status === 'done');
    const delivered = batches.getBatch('b3').tasks[0].target;
    /* same content, new batch: skipped, nothing submitted */
    const second = await batches.createBatch({ batchId: 'b4', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => batches.getBatch('b4').tasks[0].status === 'exists');
    assert.equal(eng.submitted.length, 1, 'no new export was submitted');
    assert.equal(batches.getBatch('b4').tasks[0].target?.sha256, delivered.sha256);
    /* the delivery is gone: the same content is made again */
    await rm(delivered.path);
    const third = await batches.createBatch({ batchId: 'b5', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => eng.jobs.size === 2);
    assert.equal(eng.submitted.length, 2);
    await eng.end([...eng.jobs.values()][1].id);
    await waitFor(() => batches.getBatch('b5').tasks[0].status === 'done');
    /* the film changes while its task waits behind another export: it pauses, and only the person's choice moves it on */
    const created = await batches.createBatch({ batchId: 'b6', folder: out, preset: 'hd', targets: [{ id: 'p2' }, { id: 'p1' }] });
    await waitFor(() => eng.jobs.size === 3);
    const film = join(projects[0].path, 'bobbyfilm.html');
    await writeFile(film, '<section><video src="a.mp4" at="0" time="0,20"></video></section>');
    await eng.end([...eng.jobs.values()][2].id);
    await waitFor(() => batches.getBatch('b6').tasks[1].status === 'blocked');
    assert.equal(batches.getBatch('b6').tasks[1].reason.code, 'source-changed');
    await batches.rebaseTask('b6', created.tasks[1].taskId);
    await waitFor(() => eng.jobs.size === 4);
    await eng.end([...eng.jobs.values()][3].id);
    await waitFor(() => batches.getBatch('b6').tasks[1].status === 'done');
    assert.notEqual(batches.getBatch('b6').tasks[1].target.path, batches.getBatch('b5').tasks[0].target.path);
    assert.ok(existsSync(batches.getBatch('b5').tasks[0].target.path), 'the older version stays');
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('a full or unknown volume pauses the task with the drive named; another folder lets it go on', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1')];
    const out = join(root, 'out');
    await mkdir(out);
    const other = join(root, 'other');
    await mkdir(other);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const small = async (/** @type {string} */ dir) => ({ ok: true, volume: dir.startsWith(other) ? 'Z:' : 'C:', totalBytes: 100 * 1024 ** 3, freeBytes: dir.startsWith(other) ? 80 * 1024 ** 3 : 10 * 1024 * 1024 });
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: small });
    ref.current = batches;
    const made = await batches.createBatch({ batchId: 'b7', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => batches.getBatch('b7').tasks[0].status === 'blocked');
    const reason = batches.getBatch('b7').tasks[0].reason;
    assert.equal(reason.code, 'low-space');
    assert.equal(reason.volume, parse(out).root);
    assert.ok(reason.needBytes > 0 && reason.freeBytes === 10 * 1024 * 1024 && reason.shortBytes > 0, 'needs, free and shortfall are numbers');
    assert.equal(eng.submitted.length, 0, 'nothing is rendered without room');
    /* another folder with room: the paused task goes on */
    await batches.setFolder('b7', other);
    await waitFor(() => eng.jobs.size === 1);
    await eng.end([...eng.jobs.values()][0].id);
    await waitFor(() => batches.getBatch('b7').tasks[0].status === 'done');
    assert.equal(eng.submitted[0].folder, other);
    assert.ok(batches.getBatch('b7').tasks[0].estimateBytes > 0);
    assert.ok(made.tasks[0].estimateBytes > 0);
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('space that cannot be read pauses the task as unknown, never as room enough', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-'));
  try {
    const projects = [await project(root, 'p1')];
    const out = join(root, 'out');
    await mkdir(out);
    const queuePath = join(root, 'userdata', 'exports-queue.json');
    /** @type {{ current: any }} */
    const ref = { current: null };
    const eng = engine(ref);
    const unknown = async () => ({ ok: false, volume: 'Y:' });
    const batches = createBatches({ exports: eng.api, projectOf: async (id) => projects.find((p) => p.id === id) ?? null, queuePath, space: unknown });
    ref.current = batches;
    await batches.createBatch({ batchId: 'b8', folder: out, preset: 'hd', targets: [{ id: 'p1' }] });
    await waitFor(() => batches.getBatch('b8').tasks[0].status === 'blocked');
    assert.equal(batches.getBatch('b8').tasks[0].reason.code, 'space-unknown');
    assert.equal(eng.submitted.length, 0);
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

/* Formerly in the front-end batch-export.test.ts as `batchRequest`: the preset/frame-rate assertions now live where
   the ask is actually built (createBatch) and where its size is estimated (estimateDelivery). */
test('batch asks carry the preset resolution, quality and the project frame rate', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-batches-preset-'));
  try {
    const projects = [
      await project(root, 'p25', { fps: 25 }),
      await project(root, 'p2997', { fps: 29.97 }),
      await project(root, 'pbad', { fps: 200 }),
      await project(root, 'pnone'),
    ];
    const out = join(root, 'out');
    await mkdir(out);
    const ref = { current: /** @type {any} */ (null) };
    const eng = engine(ref);
    const batches = createBatches({
      exports: eng.api,
      projectOf: async (id) => projects.find((p) => p.id === id) ?? null,
      queuePath: join(root, 'userdata', 'exports-queue.json'),
      space: spaceOk,
    });
    ref.current = batches;

    await batches.createBatch({ batchId: 'p-sd', folder: out, preset: 'sd', targets: [{ id: 'p25' }] });
    await batches.createBatch({ batchId: 'p-hd', folder: out, preset: 'hd', targets: [{ id: 'p25' }] });
    await batches.createBatch({ batchId: 'p-def', folder: out, preset: 'default', targets: [{ id: 'p2997' }] });
    await batches.createBatch({ batchId: 'p-bad', folder: out, preset: 'hd', targets: [{ id: 'pbad' }] });
    await batches.createBatch({ batchId: 'p-none', folder: out, preset: 'hd', targets: [{ id: 'pnone' }] });

    const ask = (id) => batches.getBatch(id).tasks[0].ask;
    assert.equal(ask('p-sd').shortEdge, 720, 'SD uses 720p');
    assert.equal(ask('p-sd').quality, 'standard', 'SD uses standard quality');
    assert.equal(ask('p-hd').shortEdge, 1080, 'HD uses 1080p');
    assert.equal(ask('p-hd').quality, 'high', 'HD uses high quality');
    assert.equal(ask('p-def').shortEdge, 1080, 'default uses 1080p');
    assert.equal(ask('p-def').quality, 'high', 'default uses high quality');
    assert.equal(ask('p-def').fps, 29.97, 'a valid project rate is kept');
    assert.equal(ask('p-bad').fps, 30, 'an out-of-range rate falls back to 30');
    assert.equal(ask('p-none').fps, 30, 'a missing rate falls back to 30');
    for (const id of ['p-sd', 'p-hd', 'p-def', 'p-bad', 'p-none']) {
      assert.equal(ask(id).kind, 'video');
      assert.equal(ask(id).codec, 'h264');
      assert.equal(ask(id).frame, 'native');
      assert.equal(ask(id).audio, true);
    }
    await batches.settleShutdown();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('estimateDelivery scales with short edge, frame rate and quality', () => {
  const size = (shortEdge, fps, quality) => estimateDelivery({ ask: { shortEdge, fps, quality }, durationSec: 10 });
  assert.ok(size(720, 30, 'standard') < size(1080, 30, 'standard'), 'a larger picture needs more room');
  assert.ok(size(1080, 30, 'high') > size(1080, 30, 'standard'), 'high quality needs more room');
  assert.ok(size(1080, 60, 'high') > size(1080, 30, 'high'), 'more frames need more room');
  assert.equal(size(1080, 200, 'high'), size(1080, 30, 'high'), 'an out-of-range rate uses the 30 fps default');
  assert.equal(size(1080, Number.NaN, 'high'), size(1080, 30, 'high'), 'an invalid rate uses the 30 fps default');
});
