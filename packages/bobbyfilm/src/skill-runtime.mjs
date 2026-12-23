// @ts-check
/**
 * Whether a skill's own scripts can run on this computer, for the skills list (Editor's SkillPage shows it):
 *   method   it brings no script: the agent is taught how to work
 *   runnable its scripts' needs are met here
 *   missing  a script needs something this computer does not have (`missing`: what)
 *   service  it declares what it needs beyond BobbyFilm (bobbyfilm.json `needs`)
 * Needs are read from the scripts themselves (a .py needs Python 3, one importing scenedetect needs PySceneDetect, one
 * naming ffmpeg or ffprobe needs FFmpeg), each checked once while the app runs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ffmpegOnPathVersion } from './media-tools.mjs';

/** @typedef {'method' | 'runnable' | 'missing' | 'service'} SkillRuntimeState */
/** @typedef {{ state: SkillRuntimeState, missing?: string[] }} SkillRuntime */
/** @typedef {{ scripts?: readonly string[], folder: string, needs?: unknown }} SkillLike */

/** @type {{ command: string, prefix: string[] } | null | undefined} */
let pythonSeen;
/** The Python 3 on this computer, as a command and its leading arguments, or null. Read once. */
function pythonHere() {
  if (pythonSeen !== undefined) return pythonSeen;
  /** @type {[string, string[]][]} */
  const tries = process.platform === 'win32'
    ? [['python', []], ['python3', []], ['py', ['-3']]]
    : [['python3', []], ['python', []]];
  for (const [command, prefix] of tries) {
    const r = spawnSync(command, [...prefix, '-c', 'import sys;print(sys.version_info[0])'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (!r.error && r.status === 0 && String(r.stdout).trim().startsWith('3')) return (pythonSeen = { command, prefix });
  }
  pythonSeen = null;
  return pythonSeen;
}

/** Whether that Python has the module named. */
function hasModule(/** @type {{ command: string, prefix: string[] }} */ python, /** @type {string} */ name) {
  const r = spawnSync(python.command, [...python.prefix, '-c', `import ${name}`], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  return !r.error && r.status === 0;
}

/** @type {boolean | undefined} */
let ffmpegSeen;
/** Whether an ffmpeg this app can run is here: on the PATH, or the one beside the app. Read once. */
function ffmpegHere() {
  if (ffmpegSeen !== undefined) return ffmpegSeen;
  if (ffmpegOnPathVersion()) return (ffmpegSeen = true);
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const beside = join(dirname(process.execPath), 'resources', 'runtime', 'ffmpeg', exe);
  return (ffmpegSeen = existsSync(beside));
}

/** @param {SkillLike} skill @returns {SkillRuntime} */
export function skillRuntime(skill) {
  const scripts = skill.scripts ?? [];
  if (!scripts.length) return { state: skill.needs ? 'service' : 'method' };
  const texts = scripts.map((rel) => { try { return readFileSync(join(skill.folder, rel), 'utf8'); } catch { return ''; } });
  const all = texts.join('\n');
  /** @type {string[]} */
  const missing = [];
  if (scripts.some((rel) => /\.py$/i.test(rel))) {
    const python = pythonHere();
    if (!python) missing.push('Python 3');
    else if (/\b(?:from|import)\s+scenedetect\b/.test(all) && !hasModule(python, 'scenedetect')) missing.push('PySceneDetect');
  }
  if (/\bffmpeg(?:\.exe)?\b|\bffprobe(?:\.exe)?\b/i.test(all) && !ffmpegHere()) missing.push('FFmpeg');
  if (scripts.some((rel) => /\.ps1$/i.test(rel)) && process.platform !== 'win32') missing.push('PowerShell');
  if (missing.length) return { state: 'missing', missing };
  return { state: 'runnable' };
}
