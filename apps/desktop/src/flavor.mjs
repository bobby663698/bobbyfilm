/**
 * Which BobbyFilm this process is. Two apps, each with its own name, bundle id, data folder and Editor home, so the
 * one run from this repository never shares a window, a lock or a Editor with the installed one. Projects are the
 * person's, so every app but the bench shares one library: the one ~/.bobbyfilm says (`sharedHome`; by default
 * ~/Movies/BobbyFilm/Projects, or BOBBYFILM_LIBRARY):
 *
 *   · release — the packaged app. Its Editor is the machine's Editor (~/.bobbyfilm), the one `bobbyfilm open` finds.
 *   · preview — a packaged app built with `release --preview`, "BobbyFilm Preview", to try a build in: its own data
 *               folder, Editor home and port, so it never meets an installed BobbyFilm (its package says so:
 *               `bobbyfilmFlavor`).
 *   · dev     — `pnpm --filter @bobbyfilm/desktop start`: this repository's code, with its own Editor home. A lane of
 *               it (`start --lane sound`, BOBBYFILM_DEV_LANE) is another such app beside it, "BobbyFilm Dev sound", with
 *               its own name, bundle id, data folder, Editor home and port: one for each checkout being tried at once.
 *   · bench   — `node bench/run.mjs`: this repository's code, everything (data, Editor home, projects) in the throwaway
 *               folder the benchmark names in BOBBYFILM_BENCH_DIR, so a run never touches a person's dev or installed app.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packaged = Boolean(process.versions.electron) && !process.defaultApp;

export const FLAVORS = Object.freeze({
  release: { productName: 'bobbyfilm', bundleId: 'com.bobbyfilm.desktop', editorPort: 4747, editorHome: null, library: null, sharedHome: null },
  preview: {
    productName: 'bobbyfilm Preview', bundleId: 'com.bobbyfilm.desktop.preview', editorPort: 4777,
    editorHome: join(homedir(), '.bobbyfilm-preview'), library: null, sharedHome: join(homedir(), '.bobbyfilm'),
  },
  dev: {
    productName: 'BobbyFilm Dev', bundleId: 'com.bobbyfilm.desktop.dev', editorPort: 4757,
    editorHome: join(homedir(), '.bobbyfilm-dev'), library: null, sharedHome: join(homedir(), '.bobbyfilm'),
  },
});

/** A lane's name: lowercase letters, digits and dashes, starting with a letter. */
export const LANE = /^[a-z][a-z0-9-]{0,23}$/;

/**
 * The dev app of the lane `lane` (none: BobbyFilm Dev itself). Its Editor port is taken from its name, three apart (a
 * Editor uses the two after its own) in 4800–4997, so the same lane comes back on the same port and keeps what its
 * page kept in that origin.
 * @param {string | undefined} lane
 */
export function devIdentity(lane) {
  if (!lane || !LANE.test(lane)) return FLAVORS.dev;
  let hash = 0;
  for (const c of lane) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return Object.freeze({
    productName: `BobbyFilm Dev ${lane}`, bundleId: `com.bobbyfilm.desktop.dev.${lane}`, editorPort: 4800 + (hash % 66) * 3,
    editorHome: join(homedir(), `.bobbyfilm-dev-${lane}`), library: null, sharedHome: join(homedir(), '.bobbyfilm'),
  });
}

const benchDir = process.env.BOBBYFILM_BENCH_DIR ?? '';
const BENCH = Object.freeze({
  productName: 'bobbyfilm Bench', bundleId: 'com.bobbyfilm.desktop.bench', editorPort: 4767,
  editorHome: join(benchDir, 'home'), library: join(benchDir, 'projects'), sharedHome: null, userData: join(benchDir, 'data'),
});

/** What the app's package says it was built as (`release --preview` writes `bobbyfilmFlavor`). */
function builtFlavor() {
  try {
    return JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).bobbyfilmFlavor ?? null;
  } catch { return null; }
}

export function flavorName(env = process.env, isPackaged = packaged, built = isPackaged ? builtFlavor() : null) {
  if (isPackaged) return built === 'preview' ? 'preview' : 'release';
  if (env.BOBBYFILM_DESKTOP_FLAVOR === 'dev') return 'dev';
  if (env.BOBBYFILM_DESKTOP_FLAVOR === 'bench' && env.BOBBYFILM_BENCH_DIR) return 'bench';
  return 'release';
}

/**
 * Opt-in profile for exercising the packaged binary. Keep release behavior, but separate the data,
 * single-instance lock, project library, exports and all three Editor ports from the daily installation.
 * A malformed profile must fail closed rather than opening the normal application.
 */
export function verificationProfile(env = process.env) {
  if (env.BOBBYFILM_QA_ROOT === undefined && env.BOBBYFILM_QA_PORT === undefined) return null;
  const path = env.BOBBYFILM_QA_ROOT || '';
  const port = Number(env.BOBBYFILM_QA_PORT);
  if (!isAbsolute(path) || !/^bf-qa-[a-z0-9_-]+$/i.test(basename(resolve(path))) ||
      !Number.isInteger(port) || port < 10000 || port > 65532) throw new Error('Invalid BobbyFilm QA profile or port range');
  const root = resolve(path);
  return Object.freeze({
    userData: join(root, 'data'), editorHome: join(root, 'home'), library: join(root, 'projects'),
    sharedHome: join(root, 'shared'), exports: join(root, 'exports'), communityData: join(root, 'community'),
    editorPort: port, communityPort: port + 3,
  });
}

export const FLAVOR = flavorName();
export const IDENTITY = FLAVOR === 'bench' ? BENCH : FLAVOR === 'dev' ? devIdentity(process.env.BOBBYFILM_DEV_LANE) : FLAVORS[FLAVOR];
export const PRODUCT_NAME = IDENTITY.productName;
