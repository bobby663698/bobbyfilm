// Start the bundled Community proxy with the app, so a person never double-clicks anything and sees the real
// upstream Community: the editor asks 127.0.0.1:4510, and if nothing answers we start resources/community/community-
// proxy.mjs, which forwards public reads to the official service. A service already answering (started by hand, or
// by another copy) is left alone. A remote address in community-url.txt means no local process is needed.
// Setting BOBBYFILM_COMMUNITY_MODE=local starts the offline, single-machine service instead.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the service script and its data live in an installed app (resources/community). */
function servicePaths(resourcesPath = process.resourcesPath) {
  const dir = join(resourcesPath, 'community');
  return { script: join(dir, 'community-proxy.mjs'), data: join(dir, 'community-data') };
}

/** Is something listening on this host:port? One short connection, no HTTP, no hang. */
function listening(host, port, ms = 600) {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (yes) => { socket.destroy(); done(yes); };
    socket.setTimeout(ms);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Ensure a local Community service is answering at `address`.
 * @param {{ address: string|null, node: {command:string, env?:object}, resources?:string, dataDir?:string, log?:Function }} o
 * @returns {Promise<{ started: boolean, child?: any, address: string|null, why?: string }>}
 */
export async function ensureCommunityService({ address, node, resources = process.resourcesPath, dataDir = null, log = () => {} }) {
  // A remote service is somebody else's: never start a local one for it.
  const local = !address || /(^http:\/\/)(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/.test(address);
  if (!local) return { started: false, address, why: 'remote' };

  const port = Number(/:(\d+)(?:\/|$)/.exec(address ?? '')?.[1] ?? 4510);
  if (await listening('127.0.0.1', port)) return { started: false, address, why: 'already-listening' };

  const { script, data } = servicePaths(resources);
  // The default is the official Community through a local proxy. `local` keeps the old offline, self-contained
  // service for a machine that must never reach the network.
  const offline = String(process.env.BOBBYFILM_COMMUNITY_MODE ?? '').toLowerCase() === 'local';
  const chosen = offline ? join(dirname(script), 'community-server.mjs') : script;
  if (!existsSync(chosen)) return { started: false, address, why: 'not-bundled' };

  const args = [chosen, '--host', '127.0.0.1', '--port', String(port), '--data', dataDir ?? data];
  let child;
  try {
    child = spawn(node.command, args, {
      env: { ...process.env, ...(node.env ?? {}) },
      stdio: 'ignore',
      windowsHide: true,
      detached: false, // dies with the app; no orphan server after quit
    });
  } catch (e) {
    log(`community: could not start: ${e?.message ?? e}`);
    return { started: false, address, why: 'spawn-failed' };
  }
  child.once('error', (e) => log(`community: ${e?.message ?? e}`));

  // Wait until it answers, but never hold the app's start longer than a moment.
  for (let i = 0; i < 20; i += 1) {
    if (await listening('127.0.0.1', port)) {
      log(`community: service on 127.0.0.1:${port}`);
      return { started: true, child, address };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  log(`community: service did not answer on 127.0.0.1:${port}`);
  return { started: false, child, address, why: 'no-answer' };
}

/** Stop a service this app started (a service it did not start is left alone). */
export function stopCommunityService(child) {
  if (!child || child.exitCode !== null) return;
  try { child.kill(); } catch { /* already gone */ }
}

/**
 * Keeps the Community service answering while the app runs: a service that died (it crashed, the computer was out
 * of memory) is started again, so the community panels do not stay empty until the app is restarted.
 *
 * The service is only started again when this app is the one that had it: a service someone else started (by
 * hand, or by another copy of the app) is left alone, and so is one that was never started (a remote address).
 * @param {{ address: string|null, node: {command:string, env?:object}, resources?:string, dataDir?:string, log?:Function }} options
 * @param {{ intervalMs?: number, isAlive?: () => boolean }} [watch]
 * @returns {{ stop: () => void }} how to stop watching
 */
export function watchCommunityService(options, { intervalMs = 15_000, isAlive = () => true } = {}) {
  const { log = () => {} } = options;
  /* the service this app started: only that one is watched, and only that one is started again */
  let own = null;
  let stopped = false;
  let busy = false;

  const tick = async () => {
    if (stopped || busy || !isAlive()) return;
    const port = Number(/:(\d+)(?:\/|$)/.exec(options.address ?? '')?.[1] ?? 4510);
    // Reserve the tick before the first async probe, even if it outlasts the watch interval.
    busy = true;
    try {
      if (await listening('127.0.0.1', port)) return;
      if (stopped || !isAlive()) return;
      if (own && own.exitCode === null && own.signalCode === null) return;
      const service = await ensureCommunityService(options);
      // stop() can run between spawn and the readiness probe. Only our spawn has a child handle.
      if (stopped || !isAlive()) {
        stopCommunityService(service.child);
        return;
      }
      own = service.child ?? own;
      if (service.started) log('community: the service is not answering; started it again');
      else if (service.why === 'already-listening') log('community: the service is answering again');
    } catch (e) {
      log(`community: could not start it again: ${e?.message ?? e}\n`);
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      /* the service this watch started is stopped with it: it must not outlive the app that made it */
      if (own) { try { own.kill(); } catch { /* already gone */ } own = null; }
    },
    /** The service this watch started (null: none, or one somebody else started). */
    get child() { return own; },
  };
}
