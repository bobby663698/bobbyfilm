/**
 * The `bobbyfilm` command the chat's agents run: this app's copy of the package, so the Editor it finds is the one in
 * the window, at the version the window runs. A small script in the app's data folder, put first on the agents' PATH;
 * it runs the package's CLI with the app's own Node (node-runtime.mjs). Reads no Electron module.
 *
 * BOBBYFILM_NO_UPDATE_CHECK: the CLI's "a newer bobbyfilm is out, run npx -y bobbyfilm@latest" is not for this copy. The
 * app updates itself, and with it this command and the window's Editor: there is nothing for an agent to run.
 *
 * What the command alone needs from the app is set in it, not given to the agent: the app's ffmpeg first on its PATH
 * (`ffmpeg`) and the headless browser it draws pages in (`env`, PLAYWRIGHT_BROWSERS_PATH). The agent's own commands run
 * with the person's ffmpeg and their own browsers, as in their terminal.
 */
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { nodeRuntime, onDisk } from './node-runtime.mjs';

const require = createRequire(import.meta.url);

/** The package's CLI, as the app's own Node reads it (unpacked beside app.asar). */
export function bobbyfilmCli() {
  const manifest = require.resolve('bobbyfilm/package.json');
  const bin = JSON.parse(readFileSync(manifest, 'utf8')).bin.bobbyfilm;
  return onDisk(join(dirname(manifest), bin));
}

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * The script's text: the app's Node (`node`, node-runtime.mjs: the program, and what its environment needs to be Node)
 * running the CLI with whatever it was given, with the app's ffmpeg and `env`.
 * @param {{ command: string, env: Record<string, string> }} node @param {string} cli
 */
export function commandScript(node, cli, { ffmpeg = null, env = {} } = {}) {
  const set = [...Object.entries(env).map(([k, v]) => `${k}=${sq(v)}`), ...(ffmpeg ? [`PATH=${sq(ffmpeg)}:"$PATH"`] : []),
    ...Object.entries(node.env).map(([k, v]) => `${k}=${sq(v)}`)];
  return `#!/bin/sh\n# BobbyFilm's own copy of the bobbyfilm command (written by the app; changes are lost)\n${set.map((s) => `${s} `).join('')}BOBBYFILM_NO_UPDATE_CHECK=1 exec ${sq(node.command)} ${sq(cli)} "$@"\n`;
}

/** The same for Windows: a `.cmd` (what a command line there finds as `bobbyfilm`). @param {{ command: string, env: Record<string, string> }} node @param {string} cli */
export function commandScriptWindows(node, cli, { ffmpeg = null, env = {} } = {}) {
  // Inside `set "K=V"` quotes cmd already takes & | < > ^ literally; only % needs doubling.
  const esc = (v) => String(v).replace(/%/g, '%%');
  const set = [...Object.entries(env).map(([k, v]) => `set "${k}=${esc(v)}"\r\n`), ...(ffmpeg ? [`set "PATH=${esc(ffmpeg)};%PATH%"\r\n`] : []),
    ...Object.entries(node.env).map(([k, v]) => `set "${k}=${esc(v)}"\r\n`)];
  return `@echo off\r\nrem BobbyFilm's own copy of the bobbyfilm command (written by the app; changes are lost)\r\nsetlocal\r\n${set.join('')}set BOBBYFILM_NO_UPDATE_CHECK=1\r\n"${esc(node.command)}" "${esc(cli)}" %*\r\n`;
}

/**
 * The command in `bin` as an agent's shell types it: its whole path, quoted. Some agents' shells read the person's
 * shell profile again (Codex, Cursor, CodeBuddy, Claude Code), and a PATH set there can put another `bobbyfilm` before
 * the app's: an older one installed globally, on the person's own Editor. Told to an agent whose PATH the app cannot
 * keep (agents.mjs PATH_KEPT), which the CLI then prints it as (BOBBYFILM_RUN, set by the agent's session). Null on
 * Windows, where the name on the PATH is kept.
 */
export function bobbyfilmCommand(bin, platform = process.platform) {
  return platform === 'win32' ? null : sq(`${bin}/bobbyfilm`);
}

/**
 * Write the command into `<dir>/bin` and answer that folder, for PATH. `ffmpeg`: the app's ffmpeg folder, first on the
 * command's PATH; `env`: what else it runs with. It names itself by its whole path (BOBBYFILM_RUN, bobbyfilmCommand) in
 * all it prints, the system prompt too.
 */
export function installBobbyfilmCommand(dir, { node = nodeRuntime(), platform = process.platform, ffmpeg = null, env = {} } = {}) {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  if (platform === 'win32') {
    writeFileSync(join(bin, 'bobbyfilm.cmd'), commandScriptWindows(node, bobbyfilmCli(), { ffmpeg, env }));
    return bin;
  }
  const file = join(bin, 'bobbyfilm');
  writeFileSync(file, commandScript(node, bobbyfilmCli(), { ffmpeg, env }));
  chmodSync(file, 0o755);
  return bin;
}

/**
 * Claude Code's CLAUDE_ENV_FILE for an agent session: a script it runs before each of its commands, after the person's
 * shell profile, putting the app's `bobbyfilm` (in `bin`) first on the PATH, so the agent types it by its name. The
 * person's own file (`theirs`, their shell's CLAUDE_ENV_FILE) runs first. Written beside `bin`; null on Windows.
 * @param {string} bin @param {string} [theirs] @param {string} [platform]
 */
export function claudeEnvFile(bin, theirs, platform = process.platform) {
  if (platform === 'win32') return null;
  const file = join(dirname(bin), theirs ? `claude-env-${createHash('sha256').update(theirs).digest('hex').slice(0, 8)}.sh` : 'claude-env.sh');
  writeFileSync(file, `# BobbyFilm's: the app's bobbyfilm first (written by the app; changes are lost)\n${theirs ? `[ -f ${sq(theirs)} ] && . ${sq(theirs)}\n` : ''}export PATH=${sq(bin)}:"$PATH"\n`);
  return file;
}
