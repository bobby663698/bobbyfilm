/**
 * Portable Git for the Windows installer, so version history works on a computer with no git installed.
 *
 * `BOBBYFILM_GIT_DIR` names a portable Git folder (one with `cmd/git.exe`, `mingw64` and `usr`) to bundle; otherwise
 * this finds one already on the build machine. `BOBBYFILM_SKIP_RUNTIME=git` leaves it out. The bundled folder goes to
 * `resources/runtime/git`, beside ffmpeg, the browser and Node, and `src/main.mjs` points Editor and the `bobbyfilm`
 * command at `cmd/git.exe` with BOBBYFILM_GIT.
 */
import { cpSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

/** Whether `dir` is a self-contained portable Git (not only a `git.exe` shim). */
export function isPortableGit(dir) {
  if (!dir || !existsSync(dir)) return false;
  return existsSync(join(dir, 'cmd', 'git.exe')) && existsSync(join(dir, 'mingw64', 'bin')) && existsSync(join(dir, 'usr', 'bin'));
}

/** Candidate portable Git folders on the build machine, best first. */
export function portableGitCandidates(env = process.env) {
  const out = [];
  if (env.BOBBYFILM_GIT_DIR) out.push(env.BOBBYFILM_GIT_DIR);
  const local = env.LOCALAPPDATA;
  if (local) {
    const versions = join(local, 'Programs', 'WorkBuddy', 'versions');
    if (existsSync(versions)) {
      for (const v of readdirSync(versions).sort().reverse()) {
        out.push(join(versions, v, 'resources', 'vendor', 'PortableGit'));
      }
    }
  }
  out.push('C:/Program Files/Git', 'F:/worksoft/Git');
  return out;
}

/** Find a portable Git folder to bundle, or null when none is available. */
export function findPortableGit(env = process.env) {
  return portableGitCandidates(env).find(isPortableGit) ?? null;
}

/**
 * Put a portable Git into `runtime/git`. `cpSync` merges into an existing runtime folder from an earlier build;
 * resolve symlinks in the source first so it never tries to replace a real directory with a link.
 * @param {string} runtime @param {string} dir
 */
export function bundlePortableGit(runtime, dir) {
  const from = realpathSync(dir);
  const to = join(runtime, 'git');
  cpSync(from, to, { recursive: true });
  return to;
}
