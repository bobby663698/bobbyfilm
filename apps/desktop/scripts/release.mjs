/**
 * Build the app people install: `pnpm --filter @bobbyfilm/desktop release` (`--arch=x64` for Intel Macs, default this
 * Mac's; `--unsigned` for a local try; `--platform=win --arch=x64|arm64` for the Windows installer, built here too;
 * `--official` for the project's own build; `--preview` for "BobbyFilm Preview", an app of its own to try a build in).
 *
 * Which build it is comes from the `bobbyfilm` package's product files: a build of this source uses product.json,
 * empty in the repository (no update feed: the app never looks for updates); `--official` uses product.official.json
 * (the update feed under its `desktop.updates`: the download domain's address, e.g. https://dl.example.com/desktop,
 * which the bucket serves as /desktop/<win|mac>/<arch>/latest.yml; the repository's own is a placeholder until the
 * domain is set, and an official build without one stops here). BOBBYFILM_UPDATES_URL overrides it for a build.
 *
 *   1. the window's page (shell/: Editor's editor with the chat beside it) and Editor's editor on its own (the
 *      `bobbyfilm` package's UI) are built (the chat's `@bobbyfilm/shared` is bundled into the page);
 *   2. a stage folder gets the app's own files and a plain npm install of what it needs at run time: the `bobbyfilm`
 *      package as `npm pack` makes it (what npm would publish), the agents' ACP adapters
 *      and the updater. Optional dependencies are left out: the adapters would bring the makers' own Claude Code and
 *      Codex programs (200–330 MB each), and the app uses the person's own installation instead (src/agents.mjs).
 *      The staged `bobbyfilm` package gets the build's product.json;
 *   2b. the programs the app needs that are not node modules, for the platform and chip built for, in the app's
 *      resources (runtime/; src/main.mjs puts them to use): ffmpeg and ffprobe with their license (src/ffmpeg-runtime.mjs),
 *      the headless browser Editor and `bobbyfilm` draw pages in (Playwright's, the revision the staged
 *      playwright-core takes), and the Node the app's own Node programs run on (scripts/bundled-node.mjs,
 *      src/node-runtime.mjs). People never download any of them: on a slow or blocked connection the first start used
 *      to fail there;
 *   3. electron-builder makes the .dmg (to download) and the .zip (for updates), with Electron's RunAsNode fuse off
 *      (no program on the computer can run code as BobbyFilm, so none can use what the person let BobbyFilm use: the
 *      microphone, the camera), signed with the Developer ID
 *      BOBBYFILM_SIGN_IDENTITY ("Name (TEAMID)") and notarized (APPLE_TEAM_ID, the `bobbyfilm-notary` keychain profile or
 *      BOBBYFILM_NOTARY_PROFILE), with the update feed written in (none without one). Without BOBBYFILM_SIGN_IDENTITY
 *      and APPLE_TEAM_ID the build is unsigned, as with --unsigned.
 *
 *   4. the .dmg is signed and notarized too, so the download itself opens without a warning.
 *
 * Windows: an NSIS installer (BobbyFilm-Setup-<version>-<arch>.exe, per user, no admin) and its feed (latest.yml). It is
 * built on this Mac: the program's icon and version are written into BobbyFilm.exe with resedit (rcedit would need
 * wine). Not code-signed yet (no Windows certificate): SmartScreen asks once, "More info" → "Run anyway".
 * The `bobbyfilm` package and what its CLI loads are copied out of app.asar into resources/cli before the installer is
 * made, with `bobbyfilm.cmd` and `seed-projects.cmd` beside the program (extract-cli.mjs): the command is in the
 * installed app, not only in win-unpacked. build/installer.nsh names them, so an uninstall takes them away.
 * Installing, updating and uninstalling remove the program's own files only (build/installer.nsh): whatever else is
 * in the installation folder stays.
 *
 * Output: .release/<arch>/out (git-ignored). Nothing is uploaded: official builds are published by the project's
 * release pipeline.
 */
import { execFileSync } from 'node:child_process';
import { copyRuntime, checkRuntime } from './runtime-files.mjs';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkSignedNode, fetchNode, nodeEntitlements, nodeSignedByItsMakers } from './bundled-node.mjs';
import { feedOf, updatesUrl } from './feed.mjs';
import { extractCli } from './extract-cli.mjs';
import { prepareUiInstaller } from './editor-ui-upgrade.mjs';
import { programFiles, unlistedProgramFiles } from './installer-files.mjs';
import { NODE_ENTRIES, nodeProgramFiles, unpackPatterns } from './node-programs.mjs';
import { lockedOverrides, versionsOffLock } from './locked-versions.mjs';
import { USAGE, strictTransport } from './mac-info.mjs';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/* the `bobbyfilm` package (Editor, the CLI), where node finds it */
const protocol = dirname(require.resolve('bobbyfilm/package.json'));
const asked = process.argv.find((a) => a.startsWith('--arch='))?.slice('--arch='.length);
const arch = asked === 'x64' || asked === 'arm64' ? asked : process.arch === 'arm64' ? 'arm64' : 'x64';
const win = process.argv.includes('--platform=win');
/* BOBBYFILM_RELEASE_ROOT: put the stage and installer on a drive with room when the checkout's drive is full.
   Default is the usual `apps/desktop/.release` (git-ignored). */
const releases = process.env.BOBBYFILM_RELEASE_ROOT ? resolve(process.env.BOBBYFILM_RELEASE_ROOT) : join(desktop, '.release');
const work = join(releases, win ? `win-${arch}` : arch);
const stage = join(work, 'app');
const out = join(work, 'out');
/* the Developer ID ("Name (TEAMID)") and its team, from the environment (the release pipeline's secrets) */
const IDENTITY = process.env.BOBBYFILM_SIGN_IDENTITY?.trim() || '';
const TEAM_ID = process.env.APPLE_TEAM_ID?.trim() || '';
const unsigned = process.argv.includes('--unsigned') || (!win && (!IDENTITY || !TEAM_ID));
if (unsigned && !win && !process.argv.includes('--unsigned')) {
  console.warn('BOBBYFILM_SIGN_IDENTITY and APPLE_TEAM_ID are not set: building an unsigned app (not notarized). Official builds are signed by the release pipeline.');
}

/* this build's product: its update feed (see the header) */
const official = process.argv.includes('--official');
/* --preview: "BobbyFilm Preview", to try a build in apart from an installed BobbyFilm: its own name and bundle, data
   folder, Editor home, port and projects (src/flavor.mjs `preview`, from the package's `bobbyfilmFlavor`); no updates */
const preview = process.argv.includes('--preview');
if (preview && official) throw new Error('--preview is never the official build');
const NAME = preview ? 'bobbyfilm Preview' : 'bobbyfilm';
const productFile = join(protocol, official ? 'product.official.json' : 'product.json');
const product = JSON.parse(readFileSync(productFile, 'utf8'));
/* BOBBYFILM_UPDATES_URL: the download address this build is made for when it is not the product file's (a fork's
   own bucket, or a try against a feed on this computer); an official build never goes without one */
const updates = updatesUrl({ product, file: basename(productFile), official });
/** Where the packaged app looks for updates (the release's files are uploaded there), or null: it never looks. */
export const FEED = feedOf(updates, { win, arch });
const NOTARY_PROFILE = process.env.BOBBYFILM_NOTARY_PROFILE || 'bobbyfilm-notary';

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const pkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));

/* BOBBYFILM_RESUME_BUILD=1: keep the stage made by an earlier run and go straight to electron-builder. */
const resume = process.env.BOBBYFILM_RESUME_BUILD === '1';
const runtime = join(work, 'runtime');
const nsisInclude = join(work, 'installer-ui.nsh');
const stagedUi = join(stage, 'node_modules/bobbyfilm/editor/ui/dist');
const releaseUi = join(work, 'editor-ui');
let unpacked = [];
if (!resume) {
/* 1. the window's page, and Editor's editor for the package */
/* The output folder is cleared before the build (release_win.py), so the build does not clear it again: emptying a
   folder is the one thing a build must not do on its own (it removes what is there when it fails). */
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
run(process.execPath, [vite, 'build', '--config', 'shell/vite.config.ts', '--emptyOutDir=false', '--logLevel', 'warn'], { cwd: desktop });
/* The running Editor keeps its checkout assets. Build Windows UI into its own clean release folder:
   an old lazy chunk in the checkout is not a file to ship, or a reason to keep it on an upgrade. */
if (win && existsSync(releaseUi)) renameSync(releaseUi, releaseUi + '.old-' + Date.now());
run(process.execPath, [vite, 'build', '--config', 'editor/ui/vite.config.ts', ...(win ? ['--outDir', releaseUi] : []),
  '--emptyOutDir=false', '--logLevel', 'warn'], { cwd: protocol });

/* 2. the stage */
/* Only what is made again is cleared: the stage (the app's own files) and the output (the installer). The runtime
   beside them (ffmpeg, the browser, Node) is kept: it takes a long time to fetch and does not change between builds.
   A folder that is there is moved aside rather than removed: removing thousands of files in one go is slow, and
   what is moved aside is gone with the next build anyway. */
for (const dir of [stage, out]) {
  if (existsSync(dir)) {
    /* the one that was there is moved aside under a name of its own: what is moved aside is gone with the next
       build anyway, and a folder that is emptied in one go is slow */
    renameSync(dir, `${dir}.old-${Date.now()}`);
  }
}
mkdirSync(stage, { recursive: true });
cpSync(join(desktop, 'src'), join(stage, 'src'), { recursive: true, filter: (from) => !from.endsWith('.test.mjs') });
cpSync(join(desktop, 'shell/dist'), join(stage, 'shell/dist'), { recursive: true });
/* the window's icon (src/main.mjs reads build/icon.png beside src) */
mkdirSync(join(stage, 'build'), { recursive: true });
cpSync(join(desktop, 'build/icon.png'), join(stage, 'build/icon.png'));
/* npm and pnpm run through node's own entry points: Node 22 refuses to spawn .cmd shims without a shell */
const NPM_CLI = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const PNPM_CLI = process.env.BOBBYFILM_PNPM_CJS ?? '';
const pack = (dir) => execFileSync(process.execPath, [NPM_CLI, 'pack', '--ignore-scripts', '--pack-destination', work, '--silent'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
/* the plugins that come with BobbyFilm go in the package's own folder while it is packed (the release packs with
   --ignore-scripts, so the package's prepack does not), then away again */
run(process.execPath, [join(protocol, 'scripts/bundle-plugins.mjs')], { cwd: protocol });
let packed;
try { packed = pack(protocol); } finally { run(process.execPath, [join(protocol, 'scripts/bundle-plugins.mjs'), '--clean'], { cwd: protocol }); }
const dependencies = { ...pkg.dependencies, bobbyfilm: `file:../${packed}` };
/* npm takes the versions pnpm's lockfile has (locked-versions.mjs): what the tests ran with, not the latest */
const pnpmList = PNPM_CLI
  ? execFileSync(process.execPath, [PNPM_CLI, 'list', '--prod', '--depth', 'Infinity', '--json'], { cwd: desktop, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  : execFileSync('pnpm', ['list', '--prod', '--depth', 'Infinity', '--json'], { cwd: desktop, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const lockedTree = JSON.parse(pnpmList)[0];
writeFileSync(join(stage, 'package.json'), `${JSON.stringify({
  name: 'bobbyfilm-desktop',
  productName: NAME,
  ...(preview ? { bobbyfilmFlavor: 'preview' } : {}),
  version: pkg.version,
  description: pkg.description,
  author: 'BobbyFilm',
  license: 'UNLICENSED',
  private: true,
  type: 'module',
  main: 'src/main.mjs',
  dependencies,
  overrides: lockedOverrides(lockedTree, pkg.dependencies),
}, null, 2)}\n`);
run(process.execPath, [NPM_CLI, 'install', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'], { cwd: stage });
const offLock = versionsOffLock(lockedTree, join(stage, 'node_modules'));
if (offLock.length) {
  throw new Error(`The installer's packages are not the lockfile's:\n${offLock.map((p) => `  ${p.name} ${p.version} (locked: ${p.locked.join(', ')})`).join('\n')}`);
}
if (win) {
  if (existsSync(stagedUi)) renameSync(stagedUi, join(work, 'npm-ui.old-' + Date.now()));
  cpSync(releaseUi, stagedUi, { recursive: true });
}
/* the build's product file */
cpSync(productFile, join(stage, 'node_modules/bobbyfilm/product.json'));

/* 2b. ffmpeg, the headless browser and Node, for the platform and chip built for */
mkdirSync(runtime, { recursive: true });
/* BOBBYFILM_SKIP_RUNTIME: pack the app without ffmpeg, the headless browser and Node (they are fetched once later,
   or dropped in by hand); the window opens either way and says what is missing */
/* BOBBYFILM_SKIP_RUNTIME: comma list of what not to fetch — ffmpeg, browser, node (or `all`) */
const skip = new Set((process.env.BOBBYFILM_SKIP_RUNTIME ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const skipAll = skip.has('all');
const skipFfmpeg = skipAll || skip.has('ffmpeg');
const skipBrowser = skipAll || skip.has('browser');
const skipNode = skipAll || skip.has('node');
if (skip.size) console.warn(`BOBBYFILM_SKIP_RUNTIME: skipping ${[...skip].join(', ')}`);
const { ffmpegDownloadable, fetchFfmpeg } = await import(pathToFileURL(join(desktop, 'src/ffmpeg-runtime.mjs')).href);
const platform = win ? 'win32' : 'darwin';
const localFfmpeg = process.env.BOBBYFILM_FFMPEG_DIR;
if (localFfmpeg && existsSync(localFfmpeg)) {
  /* BOBBYFILM_FFMPEG_DIR: ffmpeg.exe + ffprobe.exe already on this computer (no download) */
  const from = realpathSync(localFfmpeg);
  copyRuntime(from, join(runtime, 'ffmpeg'));
  console.log(`ffmpeg from ${from}`);
} else if (!skipFfmpeg && ffmpegDownloadable(platform, arch)) await fetchFfmpeg(join(runtime, 'ffmpeg'), { platform, arch, license: true });
else if (!skipFfmpeg) console.warn(`No ffmpeg build for ${platform}-${arch}: this app downloads none either; people install their own.`);
const localBrowsers = process.env.BOBBYFILM_BROWSERS_DIR;
if (localBrowsers && existsSync(localBrowsers)) {
  /* BOBBYFILM_BROWSERS_DIR: a ms-playwright folder already on this computer (no download). Resolve links first:
     cpSync on a symlink source tries to create a symlink at the destination and fails with EEXIST when a runtime
     folder from an earlier build is already there. */
  const from = realpathSync(localBrowsers);
  copyRuntime(from, join(runtime, 'ms-playwright'));
  console.log(`browsers from ${from}`);
} else if (!skipBrowser) {
  run(process.execPath, [join(stage, 'node_modules/playwright-core/cli.js'), 'install', 'chromium-headless-shell'], {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright'), PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: win ? 'win64' : arch === 'arm64' ? 'mac15-arm64' : 'mac15' },
  });
}
const node = skipNode ? '' : await fetchNode(join(runtime, 'node'), { platform, arch });
if (!win && !skipNode && !nodeSignedByItsMakers(node)) throw new Error(`${node} is not the Node the Node.js Foundation signed.`);
/* Portable git for version history on a computer with no git installed (portable-git.mjs). */
const skipGit = skip.has('git');
if (win && !skipGit) {
  const { findPortableGit, bundlePortableGit } = await import(pathToFileURL(join(desktop, 'scripts/portable-git.mjs')).href);
  const gitDir = findPortableGit();
  if (gitDir) console.log(`portable git: ${bundlePortableGit(runtime, gitDir)}`);
  else console.warn('No portable git found on this build machine: set BOBBYFILM_GIT_DIR to bundle one.');
}
/* what that Node runs, which it reads only outside the archive */
  unpacked = nodeProgramFiles(stage, NODE_ENTRIES);
} else {
  unpacked = nodeProgramFiles(stage, NODE_ENTRIES);
}

checkRuntime(runtime);

/* 3. the app */
const builder = require('electron-builder');
const appId = preview ? 'com.bobbyfilm.desktop.preview' : 'com.bobbyfilm.desktop';
const electronVersion = require('electron/package.json').version;
// Optional offline Windows builds use the pinned Electron package from this checkout.
let electronDist;
if (win && process.env.BOBBYFILM_LOCAL_ELECTRON === '1') {
  const local = join(dirname(require.resolve('electron/package.json')), 'dist');
  if (readFileSync(join(local, 'version'), 'utf8').trim() !== electronVersion || !existsSync(join(local, 'electron.exe'))) {
    throw new Error('The local Electron runtime does not match the pinned version');
  }
  electronDist = join(work, 'electron-' + electronVersion + '-' + Date.now());
  // electron-builder leaves the default app and version marker in custom distributions.
  cpSync(local, electronDist, { recursive: true, filter: p => p !== join(local, 'version') && p !== join(local, 'resources', 'default_app.asar') });
}
const env = unsigned || win ? { CSC_IDENTITY_AUTO_DISCOVERY: 'false' } : { APPLE_KEYCHAIN_PROFILE: NOTARY_PROFILE, APPLE_TEAM_ID: TEAM_ID };
Object.assign(process.env, env);
await builder.build({
  projectDir: stage,
  publish: 'never',
  ...(win ? { win: ['nsis'] } : { mac: ['dmg', 'zip'] }),
  [arch]: true,
  config: {
    /* a Mac app: its system connections encrypted but to this computer, after electron-builder opened them to any
       (mac-info.mjs), then its Node signed apart (signNode); both before the app is signed */
    afterPack: win ? windowsAfterPack : (context) => {
      strictTransport(join(context.appOutDir, `${NAME}.app`, 'Contents/Info.plist'));
      if (!unsigned) signNode(context);
    },
    /* unsigned on a Mac: signed ad hoc, whole, before the .dmg and .zip are made. Electron's fuses are written into
       its framework after the linker signed it, and an Apple chip kills a program whose pages no longer match its
       signature ("Code Signature Invalid") the moment it starts */
    afterSign: !win && unsigned ? (context) => adHocSign(context) : undefined,
    win: {
      icon: join(desktop, 'build/icon.ico'),
      /* resedit writes the icon and version (afterPack); rcedit would need wine on this Mac */
      signAndEditExecutable: false,
      artifactName: `${NAME.replace(' ', '-')}-Setup-\${arch}.\${ext}`,
    },
    nsis: {
      include: nsisInclude,
      /* electron-builder leaves these out of its archive and adds them back apart, skipping node_modules: the
         library's previews (node_modules/bobbyfilm/library/.../preview.mp4) would never reach the computer */
      preCompressedFileExtensions: null,
      /* the installer asks where to put the app (the person's own folder by default), so it need not live on C: */
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      perMachine: false,
      installerIcon: join(desktop, 'build/icon.ico'),
      uninstallerIcon: join(desktop, 'build/icon.ico'),
      shortcutName: NAME,
      deleteAppDataOnUninstall: false,
      artifactName: `${NAME.replace(' ', '-')}-Setup-\${arch}.\${ext}`,
    },
    appId,
    /* bobbyfilm:// links: a page of 127.0.0.1:4510 opens the app on what it names (src/deep-links.mjs) */
    protocols: [{ name: 'BobbyFilm', schemes: ['bobbyfilm'] }],
    productName: NAME,
    copyright: `Copyright © 2026 ${NAME}`,
    electronVersion,
    ...(electronDist ? { electronDist } : {}),
    asar: true,
    /* what the app's own Node runs (2b): the CLI the agents run, the agents' adapters, BobbyFilm's own agent, what Editor
       starts, and every package they need. The rest (the main process's own code, the updater) stays in the archive */
    asarUnpack: unpackPatterns(unpacked),
    files: ['src/**/*', 'shell/dist/**/*', 'build/icon.png', 'package.json', 'node_modules/**/*'],
    /* ffmpeg, the headless browser and Node (2b), as files of their own beside the archive: they run as programs */
    /* the templates (templates/ at the repo root) seed the project library on a machine with no Community service */
    extraResources: [{ from: runtime, to: 'runtime' }, { from: join(desktop, '..', '..', 'templates'), to: 'templates' }, { from: join(desktop, 'scripts', 'community-service'), to: 'community' },
      /* the black-screen self-help script: an installer puts it in resources/ where the person can find it, the zip
         carries it beside bobbyfilm.exe (check-pack and the zip build add that copy). */
      { from: join(desktop, '..', '..', '黑屏诊断.cmd'), to: '黑屏诊断.cmd' }],
    directories: { output: out, buildResources: join(desktop, 'build') },
    electronFuses: {
      /* the app never runs as Node: its Node programs have a Node of their own (2b, src/node-runtime.mjs) */
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },
    /* one feed folder for both channels: the app reads latest(-mac).yml, or beta(-mac).yml when Beta Updates is on
       (src/update-channel.mjs); publishing puts this build's feed under either name. An update downloads only the
       blocks that changed, one range a request (the downloads answer one range at a time) */
    publish: FEED ? [{ provider: 'generic', url: FEED, channel: 'latest', useMultipleRangeRequest: false }] : null,
    mac: {
      category: 'public.app-category.video',
      icon: join(desktop, 'build/icon.icns'),
      minimumSystemVersion: '13.0',
      /* the .zip the updater downloads; the .dmg has its own name (dmg.artifactName) */
      artifactName: `${NAME.replace(' ', '-')}-\${version}-\${arch}-mac.\${ext}`,
      hardenedRuntime: true,
      gatekeeperAssess: false,
      entitlements: join(desktop, 'build/entitlements.mac.plist'),
      entitlementsInherit: join(desktop, 'build/entitlements.mac.plist'),
      /* the app's Node is signed apart, with less (signNode) */
      signIgnore: ['/Contents/Resources/runtime/node/node$'],
      /* what macOS says when the app first asks for the microphone, the camera, and what it does not use (mac-info.mjs) */
      extendInfo: { ...USAGE },
      ...(unsigned ? { identity: null } : { identity: IDENTITY, notarize: true }),
    },
    /* the downloads keep one name from version to version: the website links the latest release's by it */
    dmg: { title: NAME, artifactName: `${NAME.replace(' ', '-')}-\${arch}.\${ext}` },
  },
});

if (!unsigned && !win) {
  /* the Node that ships, as electron-builder left it (mac.signIgnore): still signed for its chip, and it starts */
  const app = join(out, arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`);
  checkedNode(join(app, 'Contents/Resources/runtime/node/node'));
}
if (!unsigned && !win && FEED) {
  const app = join(out, arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  run('/usr/bin/xcrun', ['stapler', 'validate', app]);
  /* 4. the download */
  const dmg = join(out, `${NAME.replace(' ', '-')}-${arch}.dmg`);
  run('/usr/bin/codesign', ['--sign', `Developer ID Application: ${IDENTITY}`, '--timestamp', dmg]);
  run('/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', NOTARY_PROFILE, '--wait']);
  run('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
  run('/usr/sbin/spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmg]);
  /* signing and stapling changed the .dmg: the feed lists it as it is now (the updater itself takes the .zip) */
  const bytes = readFileSync(dmg);
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const feed = join(out, 'latest-mac.yml');
  const name = basename(dmg);
  writeFileSync(feed, readFileSync(feed, 'utf8').replace(new RegExp(`(- url: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\\s+sha512: )\\S+(\\n\\s+size: )\\d+`), `$1${sha512}$2${bytes.length}`));
  if (!readFileSync(feed, 'utf8').includes(sha512)) throw new Error('the feed does not list the signed .dmg');
}
console.log(`\n${readdirSync(out).filter((f) => /\.(dmg|zip|exe|yml)$/.test(f)).map((f) => join(out, f)).join('\n')}`);
console.log(`feed: ${FEED ?? 'none (a build of this source: it never looks for updates)'}`);
if (FEED && !existsSync(join(out, win ? 'latest.yml' : 'latest-mac.yml'))) process.exitCode = 1;

/**
 * The app's Node, signed as BobbyFilm's before electron-builder signs the rest (which leaves it be: mac.signIgnore),
 * with only what Node needs on the chip built for (bundled-node.mjs `nodeEntitlements`): not the app's camera and
 * microphone, which every other program in the app is signed with. Then checked, before the app is signed and
 * notarized: an Intel Node signed as the Apple-chip one stops as it starts (bobbyfilm/bobbyfilm#549).
 * @param {{ appOutDir: string }} context
 */
function signNode(context) {
  const program = join(context.appOutDir, `${NAME}.app`, 'Contents/Resources/runtime/node/node');
  execFileSync('/usr/bin/codesign', ['--force', '--sign', `Developer ID Application: ${IDENTITY}`, '--options', 'runtime', '--timestamp',
    '--identifier', `${appId}.node`, '--entitlements', nodeEntitlements(arch), program], { stdio: 'inherit' });
  checkedNode(program);
}

/** The app's Node, checked as signed for `arch` (bundled-node.mjs `checkSignedNode`), and said so. @param {string} program */
function checkedNode(program) {
  const { ran } = checkSignedNode(program, { arch });
  console.log(ran
    ? `${program}: signed for ${arch} (${basename(nodeEntitlements(arch))}), and it starts.`
    : `${program}: signed for ${arch} (${basename(nodeEntitlements(arch))}); not started: this Mac cannot run an Apple-chip program.`);
}

/** An unsigned Mac app signed ad hoc (no identity), all of it, so it starts. @param {{ appOutDir: string }} context */
function adHocSign(context) {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(context.appOutDir, `${NAME}.app`)], { stdio: 'inherit' });
}

/**
 * A Windows build, before the installer is made: the program's icon and version, then the CLI copied out of app.asar
 * beside it (extract-cli.mjs: `bobbyfilm` and `seed-projects` .cmd files run the Node the app ships with), then the
 * uninstaller's lists checked against what is in the folder, so the installer carries the CLI too.
 * @param {{ appOutDir: string }} context
 */
async function windowsAfterPack(context) {
  await windowsResources(context);
  const { files, bytes, out: cli } = extractCli(context.appOutDir);
  console.log(`CLI: ${files} files / ${(bytes / 1024 / 1024).toFixed(1)} MB -> ${cli}`);
  prepareUiInstaller(context.appOutDir, resume && !existsSync(releaseUi) ? stagedUi : releaseUi, nsisInclude);
  requireListedProgramFiles(context);
}

/**
 * The Windows uninstaller removes the program files build/installer.nsh names and nothing else, so what people keep in
 * the installation folder stays: a file of this package that it does not name would be left behind for good.
 * @param {{ appOutDir: string }} context
 */
function requireListedProgramFiles(context) {
  const lists = programFiles(readFileSync(join(desktop, 'build/installer.nsh'), 'utf8'), `${NAME}.exe`);
  const unlisted = unlistedProgramFiles(context.appOutDir, lists);
  if (unlisted.length) {
    throw new Error(`build/installer.nsh does not list these program files, so the uninstaller would leave them behind:\n${unlisted.map((path) => `  ${path}`).join('\n')}`);
  }
}

/** BobbyFilm.exe's icon and version, as rcedit would write them. */
async function windowsResources(context) {
  const ResEdit = await import('resedit');
  const PE = await import('pe-library');
  const file = join(context.appOutDir, `${NAME}.exe`);
  const exe = PE.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(join(desktop, 'build/icon.ico')));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((item) => item.data));
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ?? ResEdit.Resource.VersionInfo.createEmpty();
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  info.setFileVersion(major, minor, patch, 0, 1033);
  info.setProductVersion(major, minor, patch, 0, 1033);
  info.setStringValues({ lang: 1033, codepage: 1200 }, {
    ProductName: NAME, FileDescription: NAME, CompanyName: NAME, OriginalFilename: `${NAME}.exe`,
    InternalName: NAME, LegalCopyright: `Copyright © 2026 ${NAME}`, FileVersion: pkg.version, ProductVersion: pkg.version,
  });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(file, Buffer.from(exe.generate()));
}
