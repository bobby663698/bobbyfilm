import { spawn as spawnChild } from 'node:child_process';

/** Register the queue listener before startEditor. Only schedule idle checks once serving the shell. */
export function watchEditorTools({ onDemand, send, begin, launch, install, spawn = spawnChild, delay = 4000, timeout = 10_000 }) {
  let stopping = false, work, mediaCheck, release;
  const cancel = new Set();
  const report = (message) => { if (!stopping) send(message); };
  const finish = (error) => { release?.(error); release = null; };

  // Only the direct child started for this check can ever be stopped here.
  function run(child, ms, name) {
    return new Promise((resolve) => {
      function done(error) {
        if (!cancel.delete(stop)) return;
        clearTimeout(timer);
        resolve(error);
      }
      function stop() {
        done(name + ' timed out');
        if (child.exitCode == null && child.signalCode == null && !child.killed) {
          try { child.kill(); } catch { /* the process already exited */ }
        }
      }
      cancel.add(stop);
      const timer = setTimeout(stop, ms);
      child.once('error', (error) => done(error.message || String(error)));
      child.once('exit', (code) => done(code === 0 ? null : name + ' stopped (' + code + ')'));
    });
  }

  async function media() {
    let found = false;
    try {
      const check = (file) => run(spawn(file, ['-version'], { stdio: 'ignore', windowsHide: true }), timeout, file);
      found = (await Promise.all(['ffmpeg', 'ffprobe'].map(check))).every((error) => error === null);
    } catch { /* a program could not start */ }
    report({ type: 'ffmpeg', found });
  }

  async function browser() {
    let installing = false;
    try {
      // The film export queue uses the same gate. Release after launch, before asynchronous cleanup.
      release = begin();
      let opened;
      try {
        opened = await launch();
      } catch (error) {
        if (stopping || !/Executable doesn't exist/.test(error?.message ?? '')) throw error;
        installing = true;
        report({ type: 'browser', state: 'downloading' });
        const failure = await run(install(), 120_000, 'the download');
        if (stopping) return;
        if (failure) throw new Error(failure);
        opened = await launch();
      }
      finish(null);
      report({ type: 'browser', state: 'ready' });
      await opened.close().catch(() => {});
    } catch (error) {
      const message = error?.message || String(error);
      // A GPU probe failure does not prove a render cannot work. Only a failed installation blocks it.
      // Retry a failed download only on another real request. Never loop on the idle timer.
      if (installing && !stopping) unsubscribe = onDemand(check);
      finish(installing ? message : null);
      report({ type: 'browser', state: 'failed', message });
    }
  }

  function detach() {
    clearTimeout(idle);
    unsubscribe();
  }
  function check() {
    if (stopping) return work;
    detach();
    work = Promise.all([browser(), mediaCheck ??= media()]);
    return work;
  }
  function start() { return work ?? check(); }
  async function stop() {
    if (stopping) return;
    stopping = true;
    detach();
    finish('BobbyFilm is closing');
    for (const stopChild of cancel) stopChild();
    if (!work) return;
    // Allow a pending launch to close without consuming the main process's entire quit deadline.
    let timer;
    try { await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, 1500); })]); }
    finally { clearTimeout(timer); }
  }
  let idle;
  let unsubscribe = onDemand(start);
  function arm() {
    if (stopping || work || idle) return;
    idle = setTimeout(start, delay);
    idle.unref();
  }
  return { start, arm, stop };
}
