// @ts-check
/**
 * Resolve the ffmpeg executable for Editor's server routes. The installer ships ffmpeg beside the app, but a
 * utility process can inherit a PATH that does not include it (for example when the login shell environment is
 * merged after Editor starts). Prefer an explicit override, then a working `ffmpeg` on PATH, then the bundled one.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

/** @param {string} bin */
function runs(bin) {
  try {
    const r = spawnSync(bin, ['-hide_banner', '-version'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    return !r.error && r.status === 0;
  } catch { return false; }
}

/** The bundled ffmpeg of a packaged installation, when it exists and runs. */
export function bundledFfmpeg() {
  const candidates = [
    ...(process.resourcesPath ? [join(process.resourcesPath, 'runtime', 'ffmpeg', exe)] : []),
    join(dirname(process.execPath), 'resources', 'runtime', 'ffmpeg', exe),
    ...(process.env.BOBBYFILM_FFMPEG_DIR ? [join(process.env.BOBBYFILM_FFMPEG_DIR, exe)] : []),
    /* a source checkout whose Windows build has unpacked the runtime beside the desktop app */
    join(process.cwd(), 'apps', 'desktop', '.release', 'win-x64', 'runtime', 'ffmpeg', exe),
    join(process.cwd(), 'resources', 'runtime', 'ffmpeg', exe),
  ];
  for (const c of candidates) if (existsSync(c) && runs(c)) return c;
  return null;
}

/** @type {string | undefined} */
let resolved;

/** The ffmpeg command to spawn in server-side detection; `BOBBYFILM_FFMPEG` always wins. */
export function ffmpegBin() {
  if (process.env.BOBBYFILM_FFMPEG) return process.env.BOBBYFILM_FFMPEG;
  if (resolved !== undefined) return resolved;
  if (runs('ffmpeg')) return (resolved = 'ffmpeg');
  return (resolved = bundledFfmpeg() ?? 'ffmpeg');
}

const probeExe = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';

/**
 * The ffprobe beside the ffmpeg this Editor uses. A utility process can have a PATH without the installer's runtime
 * folder even when the app itself put it there (a login-shell merge or a different launch path), so bare `ffprobe`
 * fails there; asking for the sibling of the resolved ffmpeg makes probes work in every Editor process.
 */
export function ffprobeBin() {
  const bin = ffmpegBin();
  const sibling = join(dirname(bin), probeExe);
  if (existsSync(sibling)) return sibling;
  const bundled = bundledFfmpeg();
  if (bundled) {
    const besideBundled = join(dirname(bundled), probeExe);
    if (existsSync(besideBundled)) return besideBundled;
  }
  return probeExe;
}
