/**
 * BobbyFilm for desktop: one window of tabs, a project in each, a chat on the left and Editor on the right, one page
 * per tab (tabs.mjs). A project is picked in Editor's projects window (the tabs' `+`), and its tab opens; with no tab
 * open, the window's page is the projects (HOME).
 *
 * Editor is the open-source one (the `bobbyfilm` package), run in a utility process (editor.mjs). It serves the
 * window's page: Editor's editor, built together with the chat beside it (shell/), on Editor's own origin, so the
 * editor works as it does in a browser and the chat is a column of the same page. What happens between them happens
 * in the page (shell/bridge.ts); this process does what only the app can: the window, the agents, files on the disk,
 * ffmpeg, updates (preload.cjs). The window opens straight into the last project.
 */
import { BaseWindow, Menu, Notification, Tray, WebContentsView, app, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, powerSaveBlocker, safeStorage, screen, shell } from 'electron';
import { afterFirstPaint } from './first-paint.mjs';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problemLine, problemsFile, recentProblems, recordProblem } from 'bobbyfilm/problems';
import { engineFeatures, engineSwitches } from 'bobbyfilm/engine';
import { FLAVOR, IDENTITY as defaultIdentity, PRODUCT_NAME, verificationProfile } from './flavor.mjs';
import { filesDialogOptions, folderDialogOptions, programDialogOptions } from './folder-dialog.mjs';
import { childEnvironment, lastPathSource, loginShellEnvironment, pathOf, regQuery } from './environment.mjs';
import { startWindowEditor } from './editor.mjs';
import { applyCommunityUrl } from './community-url.mjs';
import { ensureCommunityService, stopCommunityService, watchCommunityService } from './community-auto.mjs';
import { editorSecrets, takeCreatorConfig } from './editor-secrets.mjs';
import { CHAT_MIN, EDITOR_MIN, WINDOW_MIN, placeOnDisplays, readWindowState, writeWindowState } from './window-state.mjs';
import { createPagePresentation, createPictureChecks, keepPaintedOnce, paintPage, preparePage, resurface, revealPage, syncPagePointer } from './page-presentation.mjs';
import { closeTabOrWindow, keepWindowOnClose, quitAfterEditor } from './window-lifecycle.mjs';
import { appLanguage } from './i18n/language.mjs';
import { PAGE_FAILURE_WORDS } from './i18n/page-failure.mjs';
import { QUIT_BUSY_WORDS } from './i18n/quit-busy.mjs';
import { START_FAILED_WORDS } from './i18n/start-failed.mjs';
import { shouldRestartOnGpuCrash, softwareGpuEnv } from './gpu-fallback.mjs';
import { logFile } from './log-file.mjs';
import { installMainFaultHandlers } from './main-faults.mjs';
/* Loaded right after the first splash frame (see `late modules` below): their npm dependency graphs
   (ACP, pi-mcp, electron-updater) are the heaviest part of starting the main process. */
/** @type {typeof import('./chat-ipc.mjs').readPreferences} */ let readPreferences;
/** @type {typeof import('./chat-ipc.mjs').registerChatIpc} */ let registerChatIpc;
/** @type {typeof import('./chat-ipc.mjs').writePreferences} */ let writePreferences;
import { closeAnswer, closeQuestion, closesToTray, trayMenuTemplate, trayWords } from './tray.mjs';
/** @type {typeof import('./connectors.mjs').createConnectors} */ let createConnectors;
/** @type {typeof import('./connectors.mjs').registerConnectorsIpc} */ let registerConnectorsIpc;
/** @type {typeof import('./agents.mjs').AGENTS} */ let AGENTS;
/** @type {typeof import('./agents.mjs').checkAgentProgram} */ let checkAgentProgram;
/** @type {typeof import('./agents.mjs').closeEverySession} */ let closeEverySession;
/** @type {typeof import('./agents.mjs').diagnoseAgent} */ let diagnoseAgent;
/** @type {typeof import('./agents.mjs').forgetAgentStatus} */ let forgetAgentStatus;
/** @type {typeof import('./agents.mjs').listAgents} */ let listAgents;
/** @type {typeof import('./agents.mjs').localAgent} */ let localAgent;
/** @type {typeof import('./agents.mjs').openAgentInstaller} */ let openAgentInstaller;
/** @type {typeof import('./agents.mjs').openAgentUpdate} */ let openAgentUpdate;
/** @type {typeof import('./agents.mjs').openAgentSignIn} */ let openAgentSignIn;
/** @type {typeof import('./agents.mjs').setChosenPaths} */ let setChosenPaths;
/** @type {typeof import('./agents.mjs').signOutAgent} */ let signOutAgent;
import { nodeRuntime } from './node-runtime.mjs';
/** @type {typeof import('./updates.mjs').startUpdates} */ let startUpdates;
import { logUpdateEvent, markHealthy, noteLaunch, startRollback } from './update-recovery.mjs';
import { stepAside } from './update-launch.mjs';
import { ensureFfmpeg, ffmpegDir, ffmpegDownloadable, ffmpegOnPathAsync, ffmpegUsableAsync } from './ffmpeg-runtime.mjs';
import { PATH_SEP } from './environment.mjs';
import { firstWindowsApps } from './windows-apps.mjs';
import { createTabs, projectGone } from './tabs.mjs';
import { BENCH_MIN, WORKBENCH_NAME, createBenchWindows, placeBenchWindow } from './workbench-windows.mjs';
import { turnNotice } from './turn-notices.mjs';
import { EXPORT_COMPLETED } from './i18n/turn-notices.mjs';
import { exportDockProgress, keepAwake } from './keep-awake.mjs';
import { editorRestarts } from './editor-restart.mjs';
import { PROTOCOL, createLinks, linkFromArgv, schemeOf } from './deep-links.mjs';
import { MIN_ZOOM_LEVEL, macButtonsAt, windowsButtonsHeight } from './titlebar.mjs';
import { windowRect } from './page-zoom.mjs';

const verification = verificationProfile();
const creatorConfig = takeCreatorConfig(process.env, Boolean(verification) || FLAVOR === 'bench');
const IDENTITY = verification ? { ...defaultIdentity, ...verification } : defaultIdentity;
if (verification) {
  mkdirSync(verification.userData, { recursive: true });
  process.env.BOBBYFILM_API_URL = 'http://127.0.0.1:' + verification.communityPort;
  process.env.BOBBYFILM_COMMUNITY_MODE = 'local';
}
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';
/** The page's zoom (View → Zoom In / Out, the same for each tab), which the window's buttons follow (titlebar.mjs) */
let titlebarZoom = 1;
/** Let Editor paint the title bar and its bottom edge under the Windows buttons. Match the other icons (--text-muted). */
const overlayColours = (t) => ({ color: '#00000000', symbolColor: t === 'dark' ? '#a3a3a3' : '#525252', height: windowsButtonsHeight(titlebarZoom) });

/* BOBBYFILM_SOFTWARE_GPU=1: a computer whose graphics driver cannot start Chromium's GPU process (it exits and
   Chromium ends the app: a black window) draws everything on the CPU instead. Slower previews, but the app opens.
   Shipped builds default to software rendering so a double-click opens on a machine with a broken driver; setting
   the variable to 0 opts back into the GPU for a healthy one. */
const softwareGpu = !['0', 'false', 'no'].includes(String(process.env.BOBBYFILM_SOFTWARE_GPU ?? '1').toLowerCase());
/* set when a dying GPU process has already triggered one restart into software rendering; no second restart */
let gpuRestarted = false;

/* The engine's switches, the same as exports draw with (the `bobbyfilm` package's src/engine.mjs, used by host.mjs
   launch): HTML-in-Canvas, pages rastered on the GPU, and on a Mac Skia Graphite with a 2D canvas flushed in small
   batches. Chromium keeps only the last `--enable-features`, so the engine's join any given before. */
if (!softwareGpu) {
  for (const [name, value] of engineSwitches()) app.commandLine.appendSwitch(name, value);
  if (engineFeatures().length) {
    const features = app.commandLine.getSwitchValue('enable-features');
    app.commandLine.appendSwitch('enable-features', [features, ...engineFeatures()].filter(Boolean).join(','));
  }
}
/* The preview is drawn, and its videos decoded, by the graphics chip: on a computer with two (a laptop's own beside a
   stronger one) the stronger one, as an editor asks of it, where Chromium by itself takes the one that saves power. A
   chip Chromium knows to be faulty is still left out (its blocklist stays). On a computer that asks for software
   rendering there is no chip to prefer, so this switch is left out with the rest. */
if (!softwareGpu) app.commandLine.appendSwitch('force_high_performance_gpu');
/* Some Windows networks/drivers fail Chromium's HTTP/3 requests in the main process. Use TCP for downloads
   and update checks as well as the window's requests, before any network session is created. */
app.commandLine.appendSwitch('disable-quic');
/* A double-click cannot pass --no-sandbox by hand. Machines where Chromium's own sandbox cannot start (it kills
   the GPU/utility processes) otherwise end up with a black window; run the engine unsandboxed by default. */
app.commandLine.appendSwitch('no-sandbox');
if (softwareGpu) {
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('use-gl', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

/* each flavour its own name, data folder and single-instance lock (flavor.mjs) */
app.setName(PRODUCT_NAME);
/* Windows shows a notification only for the app ID the Start menu shortcut carries: the installer's appId (release.mjs) */
if (windows) app.setAppUserModelId(IDENTITY.bundleId);
app.setPath('userData', IDENTITY.userData ?? join(app.getPath('appData'), PRODUCT_NAME));
const DATA = app.getPath('userData');
const LOGS = join(DATA, 'logs');
const EDITOR_HOME = IDENTITY.editorHome ?? process.env.BOBBYFILM_HOME ?? join(app.getPath('home'), '.bobbyfilm');
const EDITOR_PROBLEMS = problemsFile(EDITOR_HOME);
mkdirSync(LOGS, { recursive: true });
/* written a moment later, with what is said after it (log-file.mjs, #680); whatever waits goes as the app exits */
const appLog = logFile(join(LOGS, 'editor.log'));
process.on('exit', () => appLog.close());
app.on('will-quit', () => appLog.flush());
const log = (line) => appLog.write(line);
/** A line of the log said when, as a page's are: what went on in it is matched with what the person saw then. */
const timedLog = (line) => log(`${new Date().toISOString()} ${line}`);
/*
 * How far opening had come, and when (ms since the app's process started), one line a step in editor.log, once each:
 * `launch: window shown +1840 ms`. A person's "it takes a minute to open" then says from their log which step held it
 * (2026-12-11: a partner's 0.5.5 took about a minute after a double-click, and no log said where).
 *
 * BF17 P01 names the four points a person actually feels, so they can be compared run to run:
 *   cold start        — Electron's app-ready, before any window or Editor work
 *   window visible    — BaseWindow.show(), the first visible frame
 *   main interactive  — the projects page drew its titlebar and can take input
 *   project playable  — the player reports its first frame actually drawn (a navigation-only fallback is labelled)
 * The older step names stay for continuity with earlier logs.
 */
const launchSteps = new Set();
const launched = (step) => {
  if (launchSteps.has(step)) return;
  launchSteps.add(step);
  log(`launch: ${step} +${Math.round(performance.now())} ms (${app.getVersion()})\n`);
};
const editorProblem = (step, what, code) => {
  recordProblem({ area: 'editor', step, what, code, version: app.getVersion() }, { file: EDITOR_PROBLEMS });
};
installMainFaultHandlers({
  log: timedLog,
  problem: (step, what, code) => editorProblem(step, what, code),
});

/* `bobbyfilm://` links (deep-links.mjs): a page of bobbyfilm.dev opens the app on what it names. The installed BobbyFilm
   registers as the app that opens them; every other app of this repository its own scheme (schemeOf: BobbyFilm Dev
   `bobbyfilm-dev://`, in development this Electron with this app's folder), and gives `bobbyfilm://` back when it had
   taken it (before 2026-12-03 BobbyFilm Dev took it as it started, and bobbyfilm.dev's Open in BobbyFilm opened Dev).
   macOS sends one as `open-url`, even before the app is ready; Windows in the arguments, of this instance or of a
   second one */
const SCHEME = schemeOf(FLAVOR, IDENTITY.bundleId);
const links = createLinks({
  send: (link) => {
    /* before the window and its page are made (the app opening on a link), it waits for the page to take it */
    try {
      const page = activeView();
      if (!page || page.webContents.isLoading()) return false;
      focusWindow();
      page.webContents.send('desktop:open-link', link);
      return true;
    } catch { return false; }
  },
}, SCHEME);
const devArgs = process.defaultApp && process.argv[1] ? [process.execPath, [resolve(process.argv[1])]] : [];
if (!verification && SCHEME) app.setAsDefaultProtocolClient(SCHEME, ...devArgs);
if (!verification && SCHEME !== PROTOCOL && app.isDefaultProtocolClient(PROTOCOL, ...devArgs)) app.removeAsDefaultProtocolClient(PROTOCOL, ...devArgs);
app.on('open-url', (event, url) => { event.preventDefault(); links.came(url); });
links.came(linkFromArgv(process.argv, SCHEME));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else if (mac && app.isPackaged && stepAside({ dir: DATA, version: app.getVersion(), bundleId: IDENTITY.bundleId, execPath: process.execPath, argv: process.argv })) {
  /* opened while the update quitting started is being installed: running now would stop it, so the new version opens
     when it is done (update-launch.mjs) */
  launched('an update is being installed: the new version opens when it is done');
  appLog.flush();
  app.exit(0);
} else {
  app.on('second-instance', (_event, argv) => { focusWindow(); links.came(linkFromArgv(argv, SCHEME)); });
  app.whenReady().then(start).catch((error) => {
    /* A startup failure used to leave only a black window: the person saw nothing but a blank frame while editor.log
       held a TypeError (v1.0.0: tabs.offSidebar was missing from the shipped tabs.mjs). Say what broke, in the
       person's language, and point at the log and the fix instead of exiting in silence. */
    console.error(error);
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    try { log(`${new Date().toISOString()} Startup failed: ${detail.split('\n')[0]}\n${detail}\n`); } catch { /* no log */ }
    const [title, message, hint] = START_FAILED_WORDS[appLanguage(state.language, app.getPreferredSystemLanguages())] ?? START_FAILED_WORDS.en;
    const shown = detail.length > 600 ? `${detail.slice(0, 599)}…` : detail;
    try {
      const logPath = join(DATA, 'logs', 'editor.log');
      dialog.showErrorBox(`${title} — ${PRODUCT_NAME}`, `${message}\n\n${shown}\n\n${hint}\n${logPath}`);
    } catch { /* no display yet: the log still says what happened */ }
    appLog.flush();
    app.exit(1);
  });
}

/** @type {BaseWindow | null} */
let win = null;
/** The lightweight first frame shown while Editor boots; removed as soon as a real page takes over. */
let bootView = null;
const hideBoot = () => {
  if (!bootView) return;
  const v = bootView;
  bootView = null;
  if (win && !win.isDestroyed()) win.contentView.removeChildView(v);
  if (!v.webContents.isDestroyed()) v.webContents.close();
};
/** @type {ReturnType<typeof createTabs> | null} */
let tabs = null;
/** the page of each tab that has one (a tab left behind long enough has none until it is shown again) */
/** @type {Map<string, WebContentsView>} */
const views = new Map();
const unresponsivePages = new WeakSet();
let pagePresentation = null;
/** the page in front */
const activeView = () => views.get(pagePresentation?.currentId() ?? tabs?.activeId() ?? HOME) ?? null;

/* A page that stops answering is loaded again in a new renderer: one only loaded again stays in the process that hangs,
   and Windows showed a black window until the app was restarted (#676). The agents' turns go on in this process. */
/** When each page's renderer was last restarted. @type {WeakMap<WebContentsView, number>} */
const restartedAt = new WeakMap();
/** A page in front not responding is restarted after this, and again only once this has gone by. */
const HUNG_MS = 10_000, RESTART_AGAIN_MS = 5 * 60_000;
/** The page's renderer ended, and its page loaded anew in another (render-process-gone does). `asked`: by the person,
 * whenever; else not twice in RESTART_AGAIN_MS, as a page that hangs again as it comes back would go round. Says
 * whether it was. @param {WebContentsView} v @param {{ why: string, asked?: boolean, say?: (line: string) => void }} options */
function restartPage(v, { why, asked = false, say = timedLog }) {
  const contents = v.webContents;
  if (contents.isDestroyed()) return false;
  const since = Date.now() - (restartedAt.get(v) ?? -Infinity);
  if (!asked && since < RESTART_AGAIN_MS) {
    say(`page: ${why}; left as it is, its renderer restarted ${Math.round(since / 1000)} s ago\n`);
    return false;
  }
  restartedAt.set(v, Date.now());
  unresponsivePages.delete(v);
  say(`page: ${why}; its renderer restarted\n`);
  contents.forcefullyCrashRenderer();
  return true;
}
/** The menu's Reload, or its keys: the page loaded again, in a new renderer if it is not responding. @param {WebContentsView | null | undefined} v */
function reloadPage(v) {
  if (!v || v.webContents.isDestroyed()) return;
  if (unresponsivePages.has(v)) { restartPage(v, { why: 'reloaded by hand while not responding', asked: true }); return; }
  timedLog('page: reloaded by hand\n');
  v.webContents.reload();
}
/** Ctrl+Shift+R (Cmd on a Mac) is Reload's, taken before the page has it: on Windows a menu has only the keys its page
 * leaves, and one that hangs leaves none. @param {WebContentsView} v */
const takeReloadKeys = (v) => v.webContents.on('before-input-event', (event, input) => {
  if (input.type !== 'keyDown' || input.code !== 'KeyR' || !input.shift || input.alt || input.isAutoRepeat) return;
  if (mac ? !input.meta || input.control : !input.control || input.meta) return;
  event.preventDefault();
  reloadPage(v);
});
/** Hung timers, a page's at a time. @type {WeakMap<WebContentsView, ReturnType<typeof setTimeout>>} */
const hung = new WeakMap();
/** A page not responding (the person's input unanswered a while): restarted once HUNG_MS more go by so, if it is the one `shown()`. @param {WebContentsView} v @param {() => boolean} shown */
function watchHang(v, shown) {
  v.webContents.on('unresponsive', () => {
    unresponsivePages.add(v);
    timedLog('page: not responding\n');
    if (hung.has(v)) return;
    hung.set(v, setTimeout(() => {
      hung.delete(v);
      if (unresponsivePages.has(v) && !v.webContents.isDestroyed() && shown()) restartPage(v, { why: `not responding ${HUNG_MS / 1000} s on` });
    }, HUNG_MS));
  });
  v.webContents.on('responsive', () => {
    unresponsivePages.delete(v);
    clearTimeout(hung.get(v));
    hung.delete(v);
  });
}
/** something every page is told (the theme, an update, the agents…), the editors' own windows' too */
const broadcast = (channel, value) => {
  for (const v of [...views.values(), ...[...benchPages.values()].map((b) => b.view)]) if (!v.webContents.isDestroyed()) v.webContents.send(channel, value);
};
/** the tab whose page this is, or null */
const tabOf = (contents) => { for (const [id, v] of views) if (v.webContents === contents) return id; return null; };
/** a tab behind for this long lets its page go (it comes back when shown, loaded again), unless an agent works in it,
    it exports, or it is one of the KEEP_PAGES shown most lately behind the one in front: going back to a project is
    the page as it was left, at once */
const IDLE_PAGE_MS = 30 * 60_000;
const KEEP_PAGES = 3;
/** How long the tabs of projects gone are gathered before they close together (several pages told at once). */
const GONE_TOGETHER_MS = 150;
/** @type {Awaited<ReturnType<typeof startWindowEditor>> | null} */
let editor = null;
let state = readWindowState(DATA);
/**
 * The editors in windows of their own (workbench-windows.mjs): a project's workbench shown alone in a window beside the
 * main one, the chat staying in the main window. Each one's window and page while it is open, by benchKey.
 */
const benches = createBenchWindows({ saved: state.windows });
/** @type {Map<string, { window: BaseWindow, view: WebContentsView, projectId: string, workbench: string, browserAt: { x: number, y: number, width: number, height: number } | null }>} */
const benchPages = new Map();
const benchKey = (/** @type {string} */ projectId, /** @type {string} */ workbench) => `${projectId}\u0000${workbench}`;
/** the editor's window whose page this is, or null */
const benchOf = (contents) => { for (const b of benchPages.values()) if (b.view.webContents === contents) return b; return null; };
/** the editor's window in front of every other of the app's, or null (the main window is, or none) */
const focusedBench = () => { const w = BaseWindow.getFocusedWindow(); for (const b of benchPages.values()) if (b.window === w) return b; return null; };
/**
 * A page of the app's own, in whichever window: its project (null: the home page's), the window it is in, its tab of
 * the main window (null: an editor's own window, `bench`). What the app gives a project's page it gives each alike,
 * whatever workbench (whatever plugin's) the page shows.
 */
const pageOf = (contents) => {
  const id = tabOf(contents);
  if (id != null) return { projectId: id === HOME ? null : tabs?.get(id)?.projectId ?? null, window: win, tab: id, bench: null };
  const bench = benchOf(contents);
  return bench ? { projectId: bench.projectId, window: bench.window, tab: null, bench } : null;
};
/** the pages a project is open in: its tab's in the main window, and its editors' own windows' */
const pagesOfProject = (projectId) => [views.get(tabs?.byProject(projectId)?.id ?? ''), ...[...benchPages.values()].filter((b) => b.projectId === projectId).map((b) => b.view)]
  .flatMap((v) => (v && !v.webContents.isDestroyed() ? [v.webContents] : []));
let theme = 'dark';
/** whether Editor has ffmpeg: true, false, { state: 'downloading', progress } or { state: 'failed', message } (null: not known yet) */
let ffmpegFound = null;
const tellFfmpeg = (state) => { ffmpegFound = state; broadcast('desktop:ffmpeg', state); };
/** @type {ReturnType<typeof startUpdates> | null} */
let updates = null;
let quitting = false;
let editorRestartsOnExit;
/** the local Community service this process started (null: none, or one somebody else started): stopped on quit */
let communityChild = null;
/** keeps the Community service answering while the app runs: stopped on quit */
let communityWatch = null;
function markQuitting() {
  quitting = true;
  editorRestartsOnExit?.stop();
  communityWatch?.stop();
  communityWatch = null;
  stopCommunityService(communityChild);
}
let cancelWindowClose = () => {};
/** @type {ReturnType<typeof import('./local-agents-ipc.mjs').registerLocalAgentIpc> | null} */
let localAgents = null;
/** @type {ReturnType<typeof import('./agent-roster.mjs').createRoster> | null} */
let roster = null;
let agentCatalogs = null;
let agentUpdates = null;
/** the web, in tabs of its own beside a project's chat (browser.mjs) */
/** @type {ReturnType<typeof import('./browser.mjs').createBrowser> | null} */
let browser = null;
/** where each tab's page shows its project's browser, as the page last said, in its px (none: nowhere) */
/** @type {Map<string, { x: number, y: number, width: number, height: number }>} */
const browserBounds = new Map();
/** the doors on this computer the app opened for its agents (connectors.mjs, browser-door.mjs): never reached from the browser */
const agentDoors = new Set();
/** the agents' way to their project's tabs of the browser (browser-door.mjs) */
/** @type {ReturnType<typeof import('./browser-door.mjs').createBrowserDoor> | null} */
let browserDoor = null;
/** The browser of the page in front, where that page says; `raise`: above the page just brought to the front. */
function placeBrowser(raise = false) {
  const id = pagePresentation?.currentId() ?? null;
  const projectId = id && id !== HOME ? tabs?.get(id)?.projectId ?? null : null;
  const at = projectId && id ? browserBounds.get(id) ?? null : null;
  /* in the window's px: the page zoomed (View → Zoom In / Out), drawn where the page said it was too small, over
     what is up and left of its place (page-zoom.mjs) */
  browser?.place(projectId, at && windowRect(at, views.get(id)?.webContents.getZoomFactor() ?? 1), { raise });
}
/** The browser of an editor's own window, where its one page says (its Browser workbench is the one it shows). */
function placeBenchBrowser(bench) {
  if (bench.window.isDestroyed() || bench.view.webContents.isDestroyed()) return;
  browser?.place(bench.projectId, bench.browserAt && windowRect(bench.browserAt, bench.view.webContents.getZoomFactor()), { window: bench.window });
}

/** the board Editor's panes sit on (its --bg-app), so the window never flashes another color */
const BACKGROUND = { light: '#ededed', dark: '#141414' };

function focusWindow() {
  if (!win) return;
  cancelWindowClose();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Whether the main window's page `id` is the one shown, in a window in front (one covered or minimized draws nothing, rightly). */
const mainPageInFront = (id) => Boolean(win) && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused() && pagePresentation?.currentId() === id;

/**
 * The windows' pages checked for a picture when what they drew into may be gone (page-presentation createPictureChecks):
 * the page shown in the window in front, drawn again, then loaded anew if it still gives none; each step said in the
 * log with why it was checked.
 */
const checkMainPage = (v, id, say) => {
  // A Windows view can keep its previous surface even when the renderer is answering, its picture checked or not (#676):
  // it is given a new one each time it is raised or changes its conversation, and again when it shows nothing.
  if (windows) resurface(v);
  return keepPaintedOnce(v.webContents, {
    readySelector: '#root > *',
    visible: () => mainPageInFront(id) && views.get(id) === v,
    log: say,
    ...(windows ? { redraw: () => resurface(v) } : {}),
    restart: () => restartPage(v, { why: 'still no frame, and no answer', say }),
  });
};
const pictureChecks = createPictureChecks({
  check(w, why) {
    const said = (line) => log(`${new Date().toISOString()} ${why}: ${line}`);
    if (w === win) {
      const id = pagePresentation?.currentId();
      const v = id == null ? null : views.get(id);
      if (v && !v.webContents.isDestroyed()) void checkMainPage(v, id, said);
      return;
    }
    const bench = [...benchPages.values()].find((b) => b.window === w);
    if (!bench || bench.view.webContents.isDestroyed()) return;
    void keepPaintedOnce(bench.view.webContents, {
      visible: () => !w.isDestroyed() && w.isVisible() && !w.isMinimized() && w.isFocused(),
      log: said,
      ...(windows ? { redraw: () => resurface(bench.view) } : {}),
      restart: () => restartPage(bench.view, { why: 'still no frame, and no answer', say: said }),
    });
  },
});
/** Every window of the app's, to be checked for a picture once in front, for `why`. */
const checkEveryPicture = (why) => pictureChecks.suspect([win, ...[...benchPages.values()].map((b) => b.window)], why);

/** The window's client area size; on Linux fullscreen, guard against stale menu-bar height subtraction. */
function contentDimensions(target = win) {
  const viewBounds = target.contentView?.getBounds?.();
  let { width, height } = viewBounds && viewBounds.width > 0 && viewBounds.height > 0 ? viewBounds : target.getContentBounds();
  if (!mac && !windows && target.isFullScreen()) {
    const full = target.getBounds();
    width = Math.max(width, full.width);
    height = Math.max(height, full.height);
  }
  return { width, height };
}

/** Each page fills the window (only the one in front shows). */
function layout() {
  if (!win || win.isDestroyed()) return;
  const { width, height } = contentDimensions();
  for (const v of views.values()) v.setBounds({ x: 0, y: 0, width, height });
}

function saveState() {
  if (!win) return;
  const maximized = win.isMaximized() || win.isFullScreen();
  state = { ...state, maximized, bounds: maximized ? state.bounds : win.getNormalBounds(), ...(tabs ? { tabs: tabs.saved() } : {}), windows: benches.saved() };
  try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
}

/** A web page opened in the person's browser; anything else handed here (a file, a share, another app's scheme) is not opened. */
const openWeb = (/** @type {unknown} */ url) => (/^https?:\/\//i.test(String(url)) ? shell.openExternal(String(url)) : Promise.resolve());

/** Links out of the page open in the person's browser; the page never navigates away from Editor. */
function guard(contents, allowed) {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (allowed(url)) return;
    event.preventDefault();
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

/** IPC only from a tab's page or an editor's own window's (workbench-windows.mjs), its own main frame. */
const fromPage = (event) => (tabOf(event.sender) != null || benchOf(event.sender) != null) && event.senderFrame === event.sender.mainFrame;

/** A page for a tab: Editor's editor at its project (or its launcher), on Editor's origin. */
function makeView(tabId) {
  const v = new WebContentsView({
    webPreferences: {
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: !app.isPackaged,
    },
  });
  v.setBackgroundColor(BACKGROUND[theme]);
  // A newly attached view must not cover the current page with its initial blank frame.
  v.setVisible(false);
  views.set(tabId, v);
  win.contentView.addChildView(v);
  const { width, height } = contentDimensions();
  v.setBounds({ x: 0, y: 0, width, height });
  guard(v.webContents, (url) => Boolean(editor) && url.startsWith(`${editor.origin}/`));
  /* what went wrong with the page, for the log (logs/editor.log) */
  v.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (reason === 'clean-exit' || quitting) return;
    const what = `Page renderer exited (${reason}, ${exitCode})`;
    log(`${new Date().toISOString()} ${what}\n`);
    editorProblem('page renderer', what, String(exitCode));
  });
  v.webContents.on('did-fail-load', (_event, code, description, url, mainFrame) => { if (mainFrame && code !== -3 && pagePresentation?.wantedId() === tabId) timedLog(`page: ${description} (${code}) loading ${url.replace(/key=[^&]+/, 'key=…')}\n`); });
  /* not responding while it is the one shown, restarted (restartPage); Reload's keys work all the same */
  watchHang(v, () => views.get(pagePresentation?.currentId() ?? '') === v);
  takeReloadKeys(v);
  /* the page gone (a crash): it comes back where it was; the agents' turns go on in this process meanwhile */
  v.webContents.on('render-process-gone', (_event, details) => { if (details.reason !== 'clean-exit' && !quitting) setTimeout(() => { if (!v.webContents.isDestroyed()) v.webContents.reload(); }, 500); });
  return v;
}

/**
 * Every project Editor knows, those the person took off the projects list too (`?all=1`): a tab, the sidebar's
 * conversations and an agent's folder are a project's whether or not it is listed. Taken off the list is not gone.
 */
const ALL_PROJECTS = '/api/projects?all=1';

/** The page shown when no tab is open: Editor's projects (`/` with tabs). */
const HOME = 'home';
/** Where a tab's page opens: its project (no tab: the projects). */
const pageAddress = (tab, path = null) => `${editor.origin}/open?key=${editor.key}&to=${encodeURIComponent(path ?? (tab ? `/projects/${encodeURIComponent(tab.projectId)}` : '/'))}`;

let desktopExportsActive = false;
const dockProgress = new WeakMap();
function showDockProgress(list) {
  if (process.platform !== 'darwin' || !win || win.isDestroyed()) return;
  const value = exportDockProgress(desktopExportsActive, list);
  if ((dockProgress.get(win) ?? -1) === value) return;
  win.setProgressBar(value);
  dockProgress.set(win, value);
}

function exportActivity(active) {
  awake.set(active, 'export');
  desktopExportsActive = active;
  showDockProgress(tabs?.list() ?? []);
}

/** Every page told of the tabs as they are now; kept for next time. */
function tellTabs() {
  if (!tabs) return;
  const list = tabs.list();
  showDockProgress(list);
  broadcast('desktop:tabs', { tabs: list, offSidebar: tabs.offSidebar() });
  saveState();
}

/**
 * BF17 P01: a project is playable only when its *own* page says the navigation is ready. The projects list being
 * drawn is not that: a double-click can still be waiting on the film. Poll the page's own marker with a timer (not
 * requestAnimationFrame, which a hidden/benchmark view may never run), log once, and leave the page untouched.
 * @param {string} id @param {WebContentsView} v
 */
function noteProjectPlayable(id, v) {
  if (id === HOME || !tabs?.get(id)) return;
  const projectId = String(tabs.get(id).projectId ?? '');
  /* ids are generated as [\w-]{6,40}; refuse anything else rather than build a selector from it blindly */
  if (!/^[\w-]{6,40}$/.test(projectId)) return;
  const contents = v.webContents;
  if (!contents || contents.isDestroyed()) return;
  /* prefer the real first-frame marker the player sets once a picture is drawn; the navigation marker is only a
     fallback for a project whose player cannot draw (so a broken film does not hang the launch metric forever). */
  const frameSelector = `[data-project-first-frame="${projectId}"]`;
  const navSelector = `[data-project-navigation-ready="${projectId}"]`;
  const probe = `new Promise((resolve) => {
    const frame = ${JSON.stringify(frameSelector)};
    const nav = ${JSON.stringify(navSelector)};
    const done = (ok, real) => { clearInterval(timer); clearTimeout(stop); resolve({ ok, real }); };
    const timer = setInterval(() => {
      if (document.body?.getAttribute('data-project-first-frame') === ${JSON.stringify(projectId)}) return done(true, true);
      if (document.querySelector(nav)) return done(true, false);
    }, 50);
    const stop = setTimeout(() => done(false, false), 15000);
  })`;
  void contents.executeJavaScript(probe).then((r) => {
    if (r?.ok && r.real) launched('project playable');
    else if (r?.ok) launched('project playable (navigation only)');
  }).catch(() => {});
}

function presentation() {
  if (pagePresentation) return pagePresentation;
  /* a project's page is raised as soon as its top bar is there: what has not come yet holds its place and says it is
     loading (its chat's spinner, its editor's place while the chat reads, shell/workbenches EditorPending; a workbench's
     box while its module loads; the film's picture while it draws). Kept out of sight until all of it was drawn, a
     project opened late, with nothing to show the click was taken (River, 2026-12-12: "why does opening a project take
     so long with nothing happening, shouldn't a double click open it at once", then "click and it goes at once; what
     has not loaded yet holds its place with a loading hint") */
  const frameOptions = id => ({ readySelector: id === HOME ? '[data-titlebar]' : `[data-project-navigation-ready="${tabs?.get(id)?.projectId}"], [data-page-ready="error"]` });
  const stage = (id, v, paint) => {
    // Restoring a hidden NSView invalidates its old surface. Refresh it underneath the outgoing page first.
    win.contentView.addChildView(v, 0);
    v.setVisible(true);
    v.webContents.setBackgroundThrottling(false);
    if (win.isFocused()) syncPagePointer(v.webContents, screen.getCursorScreenPoint(), win.getContentBounds());
    const settle = (failed = false) => {
      if (v.webContents.isDestroyed()) return;
      const current = pagePresentation?.currentId() === id;
      if (failed || current || pagePresentation?.wantedId() !== id) v.webContents.setBackgroundThrottling(true);
      if (!current && (failed || pagePresentation?.wantedId() !== id)) v.setVisible(false);
    };
    // Keep the destination painting until present() raises it; throttling it while still occluded can invalidate
    // the refreshed surface again. Obsolete/failed requests go back to sleep without ever being exposed.
    return paint().then(value => { settle(); return value; }, error => { settle(true); throw error; });
  };
  return pagePresentation ??= createPagePresentation({
    fallback: HOME,
    prepare(id) {
      const v = makeView(id);
      const url = pageAddress(id === HOME ? null : tabs?.get(id));
      // A covered Aura view (Windows, Linux) can stop drawing. Load its document and let it paint after it is raised.
      const ready = mac
        ? stage(id, v, () => preparePage(v.webContents, url, frameOptions(id)))
        : preparePage(v.webContents, url, { waitForPaint: false });
      void Promise.resolve(ready).then(() => noteProjectPlayable(id, v), () => {});
      return { view: v, ready };
    },
    resume: mac ? (id, v) => stage(id, v, () => paintPage(v.webContents, frameOptions(id))) : undefined,
    canKeep: v => !unresponsivePages.has(v) && !v.webContents.isDestroyed() && !v.webContents.isCrashed(),
    present(id, v) {
      if (!win) return;
      revealPage(win.contentView, v, views.values());
      hideBoot();
      /* raised, it shows a picture: one that gives none is drawn again, then loaded anew (page-presentation keepPainted) */
      void checkMainPage(v, id, (line) => timedLog(`raised: ${line}`));
      if (mac) v.webContents.setBackgroundThrottling(true);
      tabs?.activate(id === HOME ? null : id);
      tellTabs();
      /* the pages now behind it are told: one waiting to be covered (its projects window opening another tab) is done */
      for (const page of views.values()) if (page !== v && !page.webContents.isDestroyed()) page.webContents.send('desktop:tabs:covered');
      /* the page raised lies over everything: its project's browser goes back above it, the others' out of sight */
      placeBrowser(true);
    },
    discard: destroyView,
    onError: reportPageFailure,
  });
}

let pageFailureDialog = null;
function reportPageFailure(error, id, retained) {
  if (quitting || !win) return;
  timedLog(`page: could not prepare replacement (${String(error.message).replace(/key=[^&\s)]+/g, 'key=…')})\n`);
  if (retained) {
    tabs?.activate(retained === HOME ? null : retained);
    tellTabs();
  }
  // A native message is visible even if the editor has stopped processing events.
  // If Projects also fails, expose a way to retry even when there is no usable page.
  if (id === HOME && !retained) {
    if (pageFailureDialog) pageFailureDialog.abort();
  } else if (pageFailureDialog) return;
  const controller = new AbortController();
  pageFailureDialog = controller;
  const retry = id === HOME && !retained;
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  const [message, detail, tryAgain, dismiss] = PAGE_FAILURE_WORDS[language] ?? PAGE_FAILURE_WORDS.en;
  // A window-owned sheet lets the main process continue preparing the fallback.
  void dialog.showMessageBox(win, {
    type: 'warning', title: PRODUCT_NAME, message, detail, signal: controller.signal,
    buttons: retry ? [tryAgain, dismiss] : [dismiss], cancelId: retry ? 1 : 0,
  }).then(({ response }) => {
    if (retry && response === 0 && !quitting && pagePresentation?.wantedId() === HOME && pagePresentation.currentId() !== HOME) void showPage(HOME);
  }).catch(error => timedLog(`page: could not show recovery dialog (${error.message})\n`)).finally(() => {
    if (pageFailureDialog === controller) pageFailureDialog = null;
  });
}

/** Keep only the lightweight projects page ready, without focusing it. */
function warmHome() {
  if (!tabs || !win || quitting) return;
  void presentation().warm(HOME);
}

/** A ready page replaces the old frame; a cold page is prepared before it covers it. */
function showPage(id) {
  if (!win || !editor) return Promise.resolve(false);
  return presentation().show(id).then((shown) => { if (shown && id !== HOME) warmHome(); return shown; });
}

/** Bring a tab to the front. */
function showTab(id) {
  if (!tabs || !tabs.activate(id)) return;
  const shown = showPage(id);
  tellTabs();
  return shown;
}

/** A project's tab (in front if it is open already). */
function newTab(projectId) {
  if (!tabs || typeof projectId !== 'string' || !projectId) return;
  showTab(tabs.open({ projectId }).id);
}

/** Let a tab's page go: closed, or behind too long (the tab stays). */
function destroyView(id) {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  /* a page gone says nothing of where its browser goes: said again when it is back */
  browserBounds.delete(id);
  win?.contentView.removeChildView(v);
  if (!v.webContents.isDestroyed()) v.webContents.close();
}

function dropView(id) { if (pagePresentation) pagePresentation.drop(id); else destroyView(id); }

/** Close a tab; one whose agent is still at work, only once the person says so. */
async function closeTab(id) {
  if (!tabs || !win) return;
  const tab = tabs.get(id);
  if (!tab) return;
  if (tab.working) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Close Tab', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'An agent is still working in this project.', detail: 'Closing the tab stops it.',
    });
    if (response !== 0) return;
  }
  const next = tabs.close(id);
  presentation().retire(id);
  browser?.closeProject(tab.projectId);
  browserDoor?.forget(tab.projectId);
  /* its editors in windows of their own go with it */
  closeBenchesOf([tab.projectId]);
  if (next) showTab(next.id);
  else { showPage(HOME); tellTabs(); }
}

/**
 * Projects gone (deleted, here or elsewhere; their folders gone; taken off the list, which the Projects page and the
 * sidebar share, lib/project-listing, one an agent is at work in kept on it): their tabs close without asking, all those
 * told within a moment together, and none can be opened again (tabs.mjs `closeProjects`). Each page of such a project
 * says so, and the page that deleted them says which. The one in front among them, the window shows the projects
 * (HOME, its Projects page), where the person was deleting it, never another project's page brought forward.
 */
const goneProjects = new Set();
let goneTimer = /** @type {NodeJS.Timeout | null} */ (null);
function projectsGone(/** @type {string[]} */ projectIds) {
  for (const id of projectIds) if (typeof id === 'string' && id) goneProjects.add(id);
  if (!goneTimer) goneTimer = setTimeout(closeGoneTabs, GONE_TOGETHER_MS);
}
function closeGoneTabs() {
  goneTimer = null;
  const ids = [...goneProjects];
  goneProjects.clear();
  if (!tabs || !win || !ids.length) return;
  /* every page's Projects list leaves them out at once, the home's among them before it is shown (ProjectsLibrary) */
  broadcast('desktop:projects:gone', ids);
  const before = tabs.activeId();
  const { closed, front } = tabs.closeProjects(ids);
  if (!closed.length) { saveState(); return; }
  for (const id of closed) presentation().retire(id);
  for (const projectId of ids) { browser?.closeProject(projectId); browserDoor?.forget(projectId); }
  closeBenchesOf(ids);
  if (front) showTab(front.id);
  else {
    /* the one in front gone: the home on its Projects page, whatever page of the sidebar it was left on */
    if (before && closed.includes(before)) views.get(HOME)?.webContents.send('desktop:tabs:pick');
    showPage(HOME);
    tellTabs();
  }
}

/* ── editors in windows of their own (workbench-windows.mjs): a project's workbench alone in a window of its own,
   beside the main window or on another screen, so the person cuts with the chat on one side and the editor on the
   other (River, 2026-12-07: a plugin's tab in a window of its own, for split screens). The chat stays in the main window: what the
   editor points at goes to it (toChatOf), and what the chat points at in the editor comes to it (desktop:windows:to-editor). ── */

/** Every page told of the editors in windows of their own; kept for next time. */
function tellBenches() {
  broadcast('desktop:windows', benches.list());
  saveState();
}

/**
 * A project's workbench in a window of its own (brought to the front when it is in one already): a page of Editor's at
 * the project (`page`: one of its timelines shown), told by its preload which workbench it shows alone. `at`: where its
 * tab was dropped, out of the main window (its top bar under the pointer); `quiet`: opened again as the app opens,
 * behind the window in front.
 */
function openBench({ projectId, page = projectId, workbench, at = null, quiet = false }) {
  if (!win || !editor || quitting) return false;
  const there = benchPages.get(benchKey(projectId, workbench));
  if (there) { showBench(there); return true; }
  const kept = benches.get(projectId, workbench)?.bounds ?? null;
  const entry = benches.open({ projectId, page, workbench });
  /* where it is from the first: unmoved, it opens there again */
  const taken = [...benchPages.values()].flatMap((b) => (b.window.isDestroyed() ? [] : [b.window.getBounds()]));
  const bounds = placeBenchWindow({ at, kept, main: win.getBounds(), displays: screen.getAllDisplays(), taken });
  benches.moved(projectId, workbench, bounds);
  const w = new BaseWindow({
    ...bounds,
    minWidth: BENCH_MIN.width,
    minHeight: BENCH_MIN.height,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: BACKGROUND[theme],
    /* the main window's frame: no title bar, Editor's top bar is it (titlebar.mjs) */
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: macButtonsAt(1) } : {}),
    ...(windows ? { titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColours(theme), height: windowsButtonsHeight(1) }, autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
    ...(!mac && !windows ? { autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
  });
  const v = new WebContentsView({
    webPreferences: {
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: !app.isPackaged,
      /* which workbench the page shows alone (preload.cjs `window`) */
      additionalArguments: [`--bobbyfilm-window=${encodeURIComponent(JSON.stringify({ projectId, workbench }))}`],
    },
  });
  v.setBackgroundColor(BACKGROUND[theme]);
  w.contentView.addChildView(v);
  const fit = () => {
    if (w.isDestroyed()) return;
    const { width, height } = contentDimensions(w);
    v.setBounds({ x: 0, y: 0, width, height });
  };
  const syncFit = () => {
    fit();
    if (!mac && !windows) {
      setTimeout(fit, 50);
      setTimeout(fit, 200);
    }
  };
  fit();
  w.on('resize', fit);
  w.contentView.on('bounds-changed', fit);
  w.on('maximize', syncFit);
  w.on('unmaximize', syncFit);
  const bench = { window: w, view: v, projectId, workbench, browserAt: null };
  benchPages.set(benchKey(projectId, workbench), bench);
  /* not responding in its window in front, restarted (restartPage) */
  watchHang(v, () => !w.isDestroyed() && w.isVisible() && !w.isMinimized());
  takeReloadKeys(v);
  guard(v.webContents, (url) => Boolean(editor) && url.startsWith(`${editor.origin}/`));
  v.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || quitting) return;
    const what = `Editor window's page renderer exited (${details.reason}, ${details.exitCode})`;
    log(`${new Date().toISOString()} ${what}\n`);
    editorProblem('page renderer', what, String(details.exitCode));
    setTimeout(() => { if (!v.webContents.isDestroyed()) v.webContents.reload(); }, 500);
  });
  /* back from the Dock, its page is checked for a picture; one to be checked is, as it comes to the front */
  w.on('restore', () => pictureChecks.suspect([w], 'window restored'));
  w.on('focus', () => pictureChecks.focused(w));
  const moved = () => {
    if (w.isDestroyed() || w.isMaximized() || w.isFullScreen() || w.isMinimized()) return;
    benches.moved(projectId, workbench, w.getBounds());
    saveState();
  };
  w.on('moved', moved);
  w.on('resized', moved);
  w.on('enter-full-screen', () => { syncFit(); v.webContents.send('desktop:full-screen', true); });
  w.on('leave-full-screen', () => { syncFit(); v.webContents.send('desktop:full-screen', false); });
  /* the browser's tabs it shows go back to the main window, out of sight, before it goes */
  w.on('close', () => browser?.leave(w));
  w.on('closed', () => {
    browser?.leave(w);
    if (benchPages.get(benchKey(projectId, workbench)) === bench) benchPages.delete(benchKey(projectId, workbench));
    if (!v.webContents.isDestroyed()) v.webContents.close();
    /* the app quitting: left open, to open again as it opens. Else the workbench is the main window's again */
    if (!quitting && benches.close(projectId, workbench)) tellBenches();
  });
  /* shown as its page is drawn (its loading screen at least), not as a blank window; dropped, at once nearly */
  let shown = false;
  const show = () => {
    if (shown || w.isDestroyed()) return;
    shown = true;
    if (quiet) w.showInactive(); else w.show();
  };
  v.webContents.once('did-finish-load', () => setTimeout(show, 150));
  setTimeout(show, 1500);
  void v.webContents.loadURL(pageAddress(null, `/projects/${encodeURIComponent(entry.page)}`)).catch(() => {});
  tellBenches();
  return true;
}

/** An editor's window to the front. */
function showBench(bench) {
  if (bench.window.isDestroyed()) return;
  if (bench.window.isMinimized()) bench.window.restore();
  bench.window.show();
  bench.window.focus();
}

/** The editors of these projects back among their tabs (their tabs closed, or the projects gone): their windows close. */
function closeBenchesOf(/** @type {Iterable<string>} */ projectIds) {
  const closed = benches.closeProjects(projectIds);
  for (const { projectId, workbench } of closed) benchPages.get(benchKey(projectId, workbench))?.window.close();
  if (closed.length) tellBenches();
}

/**
 * An editor put back into the main window (its "Back to main window"): its window closes, its project's tab comes to
 * the front, the workbench shown there. Told the tabs first, so that page has it among its tabs when asked to show it.
 */
async function dockBench(bench) {
  const { projectId, workbench } = bench;
  if (benches.close(projectId, workbench)) tellBenches();
  bench.window.close();
  if (!tabs || !win) return;
  const tab = tabs.byProject(projectId);
  if (!tab) return;
  await showTab(tab.id);
  focusWindow();
  views.get(tab.id)?.webContents.send('desktop:windows:editor', { kind: 'command', value: { type: 'show-workbench', projectId, workbench } });
}

/**
 * What an editor in a window of its own points at, told to its project's chat in the main window: a reference (⌘L,
 * "Reference in chat"), a question, a skill, what a part's tab asks, and what is selected and under the pointer. What
 * is to be said there brings the project's tab to the front of the main window, which the person has beside it.
 */
async function toChatOf(bench, kind, value) {
  if (!tabs || !win) return;
  const tab = tabs.byProject(bench.projectId);
  if (!tab) return;
  const said = kind === 'refer' || kind === 'ask' || kind === 'skill' || kind === 'part-ask';
  if (said && tabs.activeId() !== tab.id) await showTab(tab.id);
  if (said && !win.isVisible()) win.showInactive();
  const page = views.get(tab.id)?.webContents;
  if (page && !page.isDestroyed()) page.send('desktop:windows:from', { kind, value });
}

/** The editors left in windows of their own as the app last quit, in them again: those of a project still in a tab. */
function restoreBenches() {
  const open = new Set(tabs?.list().map((t) => t.projectId) ?? []);
  const kept = benches.toRestore();
  benches.closeProjects(kept.filter((w) => !open.has(w.projectId)).map((w) => w.projectId));
  for (const w of kept) if (open.has(w.projectId)) openBench({ projectId: w.projectId, page: w.page, workbench: w.workbench, quiet: true });
  tellBenches();
}

/**
 * Editor's "open this project" (`bobbyfilm open`, File › Open Project…), heard by every page at once: once only. Its
 * tab comes to the front, opened if it is not.
 */
let lastOpen = { to: '', at: 0 };
function openInTabs(to) {
  if (!tabs || typeof to !== 'string') return;
  if (to === lastOpen.to && Date.now() - lastOpen.at < 2000) return;
  lastOpen = { to, at: Date.now() };
  const projectId = /^\/projects\/([\w-]+)/.exec(to)?.[1] ?? null;
  if (projectId) newTab(projectId);
}

/**
 * The window opens on the projects (HOME, its Projects page), with no project open, whatever was open last time.
 * The tabs from the last session can be opened
 * again (File › Reopen Closed Tab), the one in front last first. Only of projects on the list, which the Projects page
 * and the sidebar share: a tab of one taken off it, as of one gone, is not opened again (River, 2026-12-10: "the
 * projects are all empty, so how can the sidebar still have projects"). Their editors in windows of their own go with
 * them (restoreBenches).
 */
async function openTabs(isCurrent) {
  const listed = (await editorApi('/api/projects').catch(() => null))?.projects;
  if (!isCurrent()) return;
  launched(listed ? `projects listed (${listed.length})` : 'projects not listed');
  const projects = listed?.filter((p) => !projectGone(listed, p.id)) ?? [];
  tabs = createTabs({ saved: state.tabs ?? null });
  /* A failed project-list request leaves the saved tabs available for another try. */
  if (listed) {
    const known = new Set(projects.map((p) => p.id));
    tabs.closeProjects(tabs.list().map((t) => t.projectId).filter((id) => !known.has(id)));
  }
  /* Keep the previous tabs available to reopen, without treating startup as a sidebar removal. */
  const front = tabs.activeId();
  for (const t of tabs.list()) if (t.id !== front) tabs.close(t.id, { keepOnSidebar: true });
  if (front) tabs.close(front, { keepOnSidebar: true });
  // A requested page can still be loading. Count readiness only after presentation and tab setup.
  tellTabs();
  const shown = await showPage(HOME);
  launched(shown ? 'first page drawn' : 'first page not drawn');
  if (shown && isCurrent()) launched('main interactive');
}

/** The projects the chat's agents work in, and wait for an answer in, by Editor's ids (from their folders), on each tab. */
let projectPaths = new Map();
const agentFolders = { working: /** @type {string[]} */ ([]), asking: /** @type {string[]} */ ([]) };
async function tellTabsWorking({ working = agentFolders.working, asking = agentFolders.asking } = {}) {
  Object.assign(agentFolders, { working, asking });
  if (!tabs) return;
  if ([...working, ...asking].some((f) => !projectPaths.has(f))) {
    projectPaths = new Map((await editorApi(ALL_PROJECTS).catch(() => ({ projects: [] }))).projects.map((p) => [p.path, p.id]));
  }
  const ids = (folders) => folders.map((f) => projectPaths.get(f)).filter(Boolean);
  if (tabs.setAgents(ids(agentFolders.working), ids(agentFolders.asking))) tellTabs();
}

async function editorApi(path, method = 'GET', body = undefined, signal = undefined) {
  const res = await fetch(`${editor.origin}${path}`, {
    method,
    signal,
    headers: { 'x-editor-key': editor.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const said = await res.json().catch(() => null);
    /* with what Editor calls it (`code`: 'gone', 'dirty'…), for the caller to tell apart */
    throw Object.assign(new Error(said?.error ?? `Editor answered ${res.status}`), typeof said?.code === 'string' ? { code: said.code } : {});
  }
  return res.json();
}

/** The API path of Editor's project in the folder `dir`. */
async function projectApi(dir) {
  const { projects } = await editorApi(ALL_PROJECTS);
  const found = projects.find((p) => p.path === dir);
  if (!found) throw Object.assign(new Error('not a project of Editor\'s'), { code: 'gone' });
  return `/api/projects/${encodeURIComponent(found.id)}`;
}

/** A report the main process can copy without calling the Editor utility or an agent. */
function offlineEditorReport() {
  let recent;
  try {
    recent = recentProblems({ file: EDITOR_PROBLEMS, days: 7 }).filter((p) => p.area === 'editor').slice(-12).map(problemLine);
  } catch {
    recent = ['The local problem log could not be read.'];
  }
  return [
    `BobbyFilm ${app.getVersion()} (${FLAVOR}) · ${process.platform} ${process.arch} · Electron ${process.versions.electron}`,
    `Report copied at ${new Date().toISOString()}`,
    `Editor utility process: ${editor?.child.pid == null ? 'not running' : 'present'}`,
    '',
    'Recent Editor problems:',
    ...(recent.length ? recent : ['No Editor problems recorded in the last 7 days.']),
  ].join('\n');
}

/**
 * A folder picked by the person (null: cancelled): with no options, one to open as a project (any folder: one not yet
 * a project becomes one); with Editor's own words and starting folder, any other (see folder-dialog.mjs).
 */
async function pickFolder(options, parent = win) {
  const { canceled, filePaths } = await dialog.showOpenDialog(parent && !parent.isDestroyed() ? parent : win, folderDialogOptions(options));
  return canceled || !filePaths[0] ? null : filePaths[0];
}

/** Files picked by the person (none: cancelled), for the media pane's Import (see folder-dialog.mjs filesDialogOptions). */
async function pickFiles(options, parent = win) {
  const { canceled, filePaths } = await dialog.showOpenDialog(parent && !parent.isDestroyed() ? parent : win, filesDialogOptions(options));
  return canceled ? [] : filePaths;
}

/** File › Open Project…: the folder picked, shown in the window (Editor switches its pages to it). */
async function openProjectFolder() {
  const folder = await pickFolder();
  if (!folder || !editor) return;
  try {
    await editorApi('/api/open', 'POST', { path: folder, fallback: 0 });
    focusWindow();
  } catch (error) {
    void dialog.showMessageBox(win, { type: 'warning', message: 'This folder can’t be opened as a project.', detail: error.message });
  }
}

/** What the app asks before an agent changes something in a connected service (connectors.mjs `confirm`). */
const CONNECTOR_ASK = {
  en: { message: 'Let the agent use “{tool}” in {name}?', detail: 'It may change what you have in {name}.', once: 'Allow once', always: 'Allow while BobbyFilm is open', no: 'Don’t allow' },
  'zh-CN': { message: '允许智能体在 {name} 里使用「{tool}」吗？', detail: '这会改动你在 {name} 里的内容。', once: '允许一次', always: '本次打开期间都允许', no: '不允许' },
  ja: { message: 'エージェントに {name} の「{tool}」を使わせますか？', detail: '{name} の中身が変わることがあります。', once: '今回だけ許可', always: 'BobbyFilm を開いている間は許可', no: '許可しない' },
  ko: { message: '에이전트가 {name}에서 「{tool}」을(를) 쓰도록 허용할까요?', detail: '{name}에 있는 내용이 바뀔 수 있습니다.', once: '이번만 허용', always: 'BobbyFilm이 열려 있는 동안 허용', no: '허용 안 함' },
  es: { message: '¿Dejar que el agente use «{tool}» en {name}?', detail: 'Puede cambiar lo que tienes en {name}.', once: 'Permitir una vez', always: 'Permitir mientras BobbyFilm esté abierto', no: 'No permitir' },
};
/* the person's yes to a connector on this computer (connectors.mjs confirmLocal): what its entry says the agent may
   do in the app, else what BobbyFilm runs */
const CONNECTOR_LOCAL = {
  en: { message: 'Connect {app}?', detail: 'BobbyFilm will run {app}’s own MCP server on this computer, and the agents you use here can work in {app} through it.', command: 'It runs: {command}', installs: 'First it installs {need}, which it runs on, with {need}’s official installer.', yes: 'Connect', no: 'Cancel' },
  'zh-CN': { message: '连接 {app}？', detail: 'BobbyFilm 会在这台电脑上运行 {app} 自己的 MCP 服务，你在这里用的智能体都能通过它在 {app} 里工作。', command: '它会运行：{command}', installs: '会先用 {need} 的官方安装程序装好它依赖的 {need}。', yes: '连接', no: '取消' },
  ja: { message: '{app} に接続しますか？', detail: 'BobbyFilm がこのコンピュータで {app} 自身の MCP サーバーを動かし、ここで使うエージェントがそれを通じて {app} で作業できるようになります。', command: '実行するもの：{command}', installs: '先に、動作に必要な {need} を {need} の公式インストーラーで入れます。', yes: '接続', no: 'キャンセル' },
  ko: { message: '{app}에 연결할까요?', detail: 'BobbyFilm이 이 컴퓨터에서 {app}의 자체 MCP 서버를 실행하고, 여기서 쓰는 에이전트가 그것을 통해 {app}에서 작업할 수 있습니다.', command: '실행하는 것: {command}', installs: '먼저 실행에 필요한 {need}을(를) {need}의 공식 설치 프로그램으로 설치합니다.', yes: '연결', no: '취소' },
  es: { message: '¿Conectar {app}?', detail: 'BobbyFilm ejecutará en este ordenador el servidor MCP propio de {app}, y los agentes que uses aquí podrán trabajar en {app} a través de él.', command: 'Ejecuta: {command}', installs: 'Antes instala {need}, que necesita para funcionar, con el instalador oficial de {need}.', yes: 'Conectar', no: 'Cancelar' },
};

/* the own key, sealed with the system's keychain where there is one (macOS Keychain, Windows DPAPI) */
const seal = (text) => (safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from('enc:'), safeStorage.encryptString(text)]) : Buffer.from(`raw:${text}`));
const unseal = (data) => {
  const kind = data.subarray(0, 4).toString();
  return kind === 'enc:' ? safeStorage.decryptString(data.subarray(4)) : data.subarray(4).toString();
};

/** The page's theme (Editor's), for the window behind it and the system's menus and dialogs. */
function setTheme(next) {
  theme = next === 'dark' ? 'dark' : 'light';
  nativeTheme.themeSource = theme;
  win?.setBackgroundColor(BACKGROUND[theme]);
  for (const v of views.values()) v.setBackgroundColor(BACKGROUND[theme]);
  if (windows) win?.setTitleBarOverlay?.(overlayColours(theme));
  for (const b of benchPages.values()) {
    if (b.window.isDestroyed()) continue;
    b.window.setBackgroundColor(BACKGROUND[theme]);
    b.view.setBackgroundColor(BACKGROUND[theme]);
    if (windows) b.window.setTitleBarOverlay?.({ ...overlayColours(theme), height: windowsButtonsHeight(b.view.webContents.getZoomFactor()) });
  }
}

/** BobbyFilm in the Windows notification area (tray.mjs), made with the window; its menu in the app's language. */
/** @type {Tray | null} */
let tray = null;
let trayLanguage = null;
function showTray() {
  if (!windows || !win || quitting) return;
  if (!tray) {
    /* The transparent mark from shell/index.html, in the taskbar's ink. Read the system theme before
       setTheme overrides Electron's nativeTheme for Editor's menus and dialogs. */
    const icon = (dark) => here(dark ? './tray-white.png' : './tray-black.png');
    let dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI;
    tray = new Tray(icon(dark));
    tray.setToolTip(PRODUCT_NAME);
    tray.on('click', () => focusWindow());
    /* Windows broadcasts WM_SETTINGCHANGE in bursts. The taskbar can switch independently of the app. */
    let pending;
    win.hookWindowMessage(0x001a, () => {
      clearTimeout(pending);
      pending = setTimeout(async () => {
        const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
        const settings = await regQuery(key, 1500, ['REG_DWORD']);
        const light = Number(settings?.values.SystemUsesLightTheme);
        if (quitting || !tray || (light !== 0 && light !== 1) || dark === (light === 0)) return;
        dark = light === 0;
        tray.setImage(icon(dark));
      }, 250);
    });
  }
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  if (language === trayLanguage) return;
  trayLanguage = language;
  tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(trayWords(language, PRODUCT_NAME), { show: focusWindow, quit: () => app.quit() })));
}

/**
 * What × does, asked until the person says for good (tray.mjs closeQuestion): kept running in the notification area,
 * quit, or nothing. Null once said, or with no window to ask over.
 * @returns {Promise<'tray' | 'quit' | 'stay'> | null}
 */
function chooseOnClose() {
  if (!win || readPreferences(DATA).closeAsked) return null;
  const words = trayWords(appLanguage(state.language, app.getPreferredSystemLanguages()), PRODUCT_NAME);
  return dialog.showMessageBox(win, { title: PRODUCT_NAME, ...closeQuestion(words) }).then((answer) => {
    const { choice, keep } = closeAnswer(answer);
    if (keep) {
      try { broadcast('desktop:prefs', writePreferences(DATA, keep)); } catch { /* asked again next time */ }
    }
    return choice;
  });
}

/** The first time × puts the window in the notification area, where it went and how to quit (a notification). */
function toldOfTray() {
  if (readPreferences(DATA).trayTold) return;
  try { writePreferences(DATA, { trayTold: true }); } catch { /* told again next time */ }
  if (!Notification.isSupported()) return;
  const words = trayWords(appLanguage(state.language, app.getPreferredSystemLanguages()), PRODUCT_NAME);
  const shown = new Notification({ title: words.keptTitle, body: words.keptBody });
  shown.on('click', () => focusWindow());
  notices.add(shown);
  shown.on('close', () => notices.delete(shown));
  shown.show();
}

/** the notifications shown and not yet clicked or closed: one let go is garbage collected, and its click lost (macOS) */
const notices = new Set();
/** how many of them a long session keeps: an older one is closed, in Notification Center and Action Center too */
const NOTICES_KEPT = 20;

/**
 * A turn of the chat's done, stopped by an error, or waiting for the person's answer: a notification of the system's,
 * while the window is not in front and Settings › Advanced has them on (turn-notices.mjs). Clicking it brings the
 * window back on that project's tab. The taskbar button flashes (Windows), the Dock icon bounces once (macOS).
 * @param {{ kind: 'done' | 'failed' | 'asking', agent: string, cwd: string, meta: any, error?: string }} turn
 */
async function noticeTurn({ kind, agent, cwd, meta, error }) {
  if (!win || quitting || !Notification.isSupported()) return;
  const project = typeof meta?.projectTitle === 'string' && meta.projectTitle ? meta.projectTitle : basename(cwd);
  const notice = turnNotice(kind, {
    project, agent: agent === 'byok' ? null : AGENTS[agent]?.label ?? agent, error, inFront: (win.isFocused() || focusedBench() !== null) && win.isVisible(),
    on: readPreferences(DATA).notify, language: appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  if (!notice) return;
  showDesktopNotice(notice, () => {
    focusWindow();
    void (async () => {
      if (!projectPaths.has(cwd)) projectPaths = new Map((await editorApi(ALL_PROJECTS).catch(() => ({ projects: [] }))).projects.map((p) => [p.path, p.id]));
      newTab(projectPaths.get(cwd));
    })();
  });
  if (!mac) win.flashFrame(true);
  else app.dock?.bounce('informational');
}

/** Keep a live native notification until the person clicks or closes it. */
function showDesktopNotice(notice, clicked) {
  const shown = new Notification({ title: notice.title, body: notice.body });
  const done = () => notices.delete(shown);
  shown.on('click', () => { done(); clicked(); });
  shown.on('close', done);
  shown.on('failed', done);
  notices.add(shown);
  for (const old of notices) { if (notices.size <= NOTICES_KEPT) break; notices.delete(old); old.close(); }
  shown.show();
}

/** A Mac export finished while the person was away from BobbyFilm. */
function noticeExport(project) {
  if (!mac || !win || win.isDestroyed() || quitting || !Notification.isSupported()) return;
  const focused = BaseWindow.getFocusedWindow();
  if (focused && focused.isVisible() && !focused.isMinimized()) return;
  if (!readPreferences(DATA).notifyExports) return;
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  const body = /** @type {Record<string, string>} */ (EXPORT_COMPLETED)[language] ?? EXPORT_COMPLETED.en;
  showDesktopNotice({ title: PRODUCT_NAME, body }, () => { focusWindow(); newTab(project); });
}

/** The computer kept awake while an agent works or an export is queued or running. */
const awake = keepAwake(powerSaveBlocker, (on) => log(`${new Date().toISOString()} ${on ? 'keeping the computer awake for active work' : 'no active work: the computer may sleep'}\n`));

/** Tell Editor which folders the chat's agents are working in now. */
function tellWorking(/** @type {string[]} */ folders) {
  awake.set(folders.length > 0);
  if (editor?.child.pid != null) editor.child.postMessage({ type: 'working', folders });
  void tellTabsWorking({ working: folders });
}

/** Editor's questions for the person's agent that are being answered, by id: each stops with its controller. */
const asked = new Map();

/**
 * Editor asks an agent a question of its own. Canvas writing names its model; other requests use the chat's last
 * agent or the first one ready in Settings → Agents. `light`: quick work (translating), at the lightest thinking unless
 * an effort was chosen. None ready:
 * `code: 'no-agent'`, so Editor says to connect one.
 * @type {import('./editor.mjs').AskHandler}
 */
function answerEditor(message, reply) {
  if (message.type === 'ask-cancel') { asked.get(message.id)?.abort(); return; }
  const ready = (roster?.list() ?? []).filter((a) => a.status === 'ready').map((a) => a.id);
  const last = localAgents?.lastAgent();
  const agent = message.model?.agent ?? (last && ready.includes(last) ? last : ready[0]);
  if (!agent || !ready.includes(agent) || !localAgents) { reply({ type: 'answer', id: message.id, error: 'No agent is connected.', code: 'no-agent' }); return; }
  const stop = new AbortController();
  asked.set(message.id, stop);
  /* asked for as it comes (a note being written): each piece of the answer sent on its own */
  const onText = message.stream ? (delta) => reply({ type: 'answer-part', id: message.id, delta }) : undefined;
  localAgents.ask(agent, String(message.text ?? ''), stop.signal, message.model?.options, message.images, onText, { light: message.light === true })
    .then((text) => reply({ type: 'answer', id: message.id, text }))
    .catch((error) => { if (!stop.signal.aborted) reply({ type: 'answer', id: message.id, error: error?.message ?? String(error), ...(error?.code ? { code: String(error.code) } : {}) }); })
    .finally(() => asked.delete(message.id));
}

/** Editor's own key and the vault of the person's service keys, opened from the keychain once (editor-secrets.mjs) */
let secrets;

/* Electron 45: isAsyncEncryptionAvailable avoids the deprecated sync check (and the registry probe it triggers on
   Windows), so the editor's keychain check no longer holds back the first interactive frame. */
const safeStorageReady = typeof safeStorage.isAsyncEncryptionAvailable === 'function'
  ? safeStorage.isAsyncEncryptionAvailable().catch(() => false)
  : Promise.resolve(safeStorage.isEncryptionAvailable());

async function runEditor(env, getMedia, shellReady, preparingFfmpeg) {
  if (quitting) return;
  if (secrets === undefined) secrets = editorSecrets({ dataDir: DATA, available: await safeStorageReady, seal, unseal, log });
  if (quitting) return;
  let startedAt;
  let exited = false;
  launched('Editor requested');
  const next = await startWindowEditor({
    secrets: { ...secrets, creatorConfig }, getMedia, cancelled: () => quitting,
    onAsk: answerEditor,
    /* a project renamed: the chat's agents between turns in its folder stop (their next turn resumes them) */
    onRelease: (folder) => localAgents?.release(folder),
    home: env.BOBBYFILM_HOME,
    port: IDENTITY.editorPort,
    /* Editor serves the window's page as its editor (shell/: its editor with the chat beside it) */
    /* its diagnostic file takes the app's own logs too (Editor's diagnostics.mjs) */
    env: { ...env, BOBBYFILM_EDITOR_DIR: here('../shell/dist/'), BOBBYFILM_APP_LOGS: LOGS },
    log,
    onOpen: (url) => {
      /* Editor would open a browser for an address of its own: the window already shows Editor */
      if (editor && url.startsWith(editor.origin)) focusWindow();
      else if (/^https?:/i.test(url)) void shell.openExternal(url);
    },
    onBrowser: (message) => {
      if (message.type === 'ffmpeg') { if (!preparingFfmpeg() || message.found) tellFfmpeg(message.found); }
      else broadcast('desktop:editor-browser', message);
    },
    onExportActivity: exportActivity,
    onExportCompleted: noticeExport,
    onExit: (code) => {
      exited = true;
      exportActivity(false);
      if (quitting) return;
      // HOME may already be preloaded with the dead Editor's port and key. A restart
      // before initial tab setup must prepare a new document even if the old one finished.
      if (!tabs) dropView(HOME);
      const what = `Editor process exited (${code})`;
      log(`${new Date().toISOString()} ${what}\n`);
      editorProblem('utility process', what, String(code));
      editorRestartsOnExit.afterExit(startedAt ? Date.now() - startedAt : 0);
    },
  });
  if (quitting) { await next.quit(); return; }
  startedAt = Date.now();
  editor = next;
  launched('Editor started');
  // Start the service alongside module loading, but never navigate before the IPC handlers exist.
  await shellReady;
  const isCurrent = () => !quitting && !exited && editor === next && win && !win.isDestroyed();
  if (!isCurrent()) return;
  // Prepare HOME beside the project scan. Showing it before tabs exist loses early New/Open clicks.
  if (!tabs) void presentation().warm(HOME);
  /* a Editor started again hears where the agents are working */
  tellWorking(localAgents?.working() ?? []);
  /* the first time, the tabs (and the editors left in windows of their own); a Editor started again: each page stays where it was */
  if (!tabs) { await openTabs(isCurrent); if (isCurrent()) restoreBenches(); return; }
  for (const b of benchPages.values()) {
    const page = b.view.webContents;
    if (page.isDestroyed()) continue;
    const at = page.getURL();
    void page.loadURL(pageAddress(null, at.startsWith('http') ? new URL(at).pathname : `/projects/${encodeURIComponent(b.projectId)}`)).catch(() => {});
  }
  for (const [id, v] of views) {
    const page = v.webContents;
    if (page.isDestroyed()) continue;
    const at = page.getURL();
    /* A tab may close or navigate during recovery. Each remaining tab still gets the new Editor address. */
    void page.loadURL(pageAddress(tabs.get(id), at.startsWith('http') ? new URL(at).pathname : null)).catch(() => {});
  }
}

/** The desktop owns Editor. Its quit-when-idle endpoint reports work without shutting it down. */
async function editorBusy() {
  if (!editor) return false;
  const res = await fetch(`${editor.origin}/api/quit`, {
    method: 'POST', headers: { 'x-editor-key': editor.key, 'content-type': 'application/json' },
    body: JSON.stringify({ whenIdle: true }), signal: AbortSignal.timeout(3000),
  });
  // The app-owned service returns 423 when idle and 409 while a job needs it.
  if (!res.ok && res.status !== 409 && res.status !== 423) throw new Error(`Editor busy check returned ${res.status}`);
  return res.status === 409;
}

async function start() {
  launched('cold start');
  launched('app ready');
  if (!verification && process.platform === 'win32') {
    /* the launch after an update: the new version running counts until its window is up (desktop:hello below); one
       that does not get there twice in a row is put back to the version kept before it (update-recovery.mjs) */
    const recovery = noteLaunch(DATA, { version: app.getVersion() });
    if (recovery.applied) logUpdateEvent(DATA, { event: 'applied', version: app.getVersion() });
    else if (recovery.notApplied) logUpdateEvent(DATA, { event: 'not-applied', version: app.getVersion() });
    if (recovery.rollback) {
      const started = startRollback({ dir: DATA, backup: recovery.rollback });
      logUpdateEvent(DATA, { event: 'rollback', version: app.getVersion(), target: recovery.rollback.version, ok: started.ok, error: started.ok ? null : started.error });
      appLog.flush();
      app.exit(0);
      return;
    }
  }
  /* updates (updates.mjs): Restart waits while an agent's turn runs or Editor exports, either would be lost */
  ({ startUpdates } = await import('./updates.mjs'));
  updates = startUpdates({
    isolated: Boolean(verification),
    dataDir: DATA,
    productName: PRODUCT_NAME,
    getWindow: () => win,
    onState: (next) => broadcast('desktop:update', next),
    prepareRestart: async () => {
      if (localAgents?.isBusy()) return { ok: false, error: 'agent-busy' };
      return await editorBusy().catch(() => false) ? { ok: false, error: 'exporting' } : { ok: true };
    },
    /* what before-quit would do, done first (`quitting`), so the quit Squirrel starts is not held up or cancelled */
    beforeInstall: async () => {
      markQuitting();
      agentCatalogs?.close();
      localAgents?.closeAll();
      /* `installAtLaunch` can run before the late modules are assigned; load on demand when it does. */
      (await import('./agents.mjs')).closeEverySession();
      for (const v of [...views.values(), ...[...benchPages.values()].map((b) => b.view)]) v.webContents.on('will-prevent-unload', (event) => event.preventDefault());
      await editor?.quit();
      updates?.close();
    },
  });
  /* an update quitting did not install is installed now, before anything else opens (update-launch.mjs) */
  const launch = await updates.installAtLaunch({ language: state.language });
  if (launch.installing) { launched('installing an update first'); return; }
  launched('update to install looked for');
  launched('before window creation');

  const display = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1480, display.width);
  const height = Math.min(920, display.height);
  const fallback = { x: display.x + Math.round((display.width - width) / 2), y: display.y + Math.round((display.height - height) / 2), width, height };
  const bounds = placeOnDisplays(state.bounds, screen.getAllDisplays(), fallback);

  win = new BaseWindow({
    ...bounds,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: BACKGROUND[theme],
    /* the 14 px buttons 10 px below the window's 1 px outline and 10 px above the bar's line (Editor's
       DESKTOP_TITLEBAR_HEIGHT, 36), 11 px in from the outline at the left; moved as the page is zoomed (desktop:zoom) */
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: macButtonsAt(titlebarZoom) } : {}),
    /* Windows: no title bar either; its own buttons drawn over Editor's top bar, at its right, in its colors */
    ...(windows ? { titleBarStyle: 'hidden', titleBarOverlay: overlayColours(theme), autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
    ...(!mac && !windows ? { autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
  });
  if (state.maximized) win.maximize();
  launch.dismiss();
  /* Show the window and paint the splash before the rest of the shell (Browser, IPC, menu, tray) is wired up:
     those registrations do not paint the first frame and only compete with it for CPU. */
  launched('before window show');
  win.show();
  launched('window visible');
  launched('window shown');
  let firstPaint = Promise.resolve();
  if (!bootView && win && !quitting) {
    bootView = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
    win.once('closed', hideBoot);
    bootView.setBackgroundColor(BACKGROUND[theme]);
    win.contentView.addChildView(bootView);
    const fitBoot = () => { if (!win || win.isDestroyed() || !bootView) return; const b = contentDimensions(); bootView.setBounds({ x: 0, y: 0, width: b.width, height: b.height }); };
    fitBoot();
    win.on('resize', fitBoot);
    bootView.webContents.once('dom-ready', () => launched('splash DOM ready'));
    const splash = bootView.webContents;
    const loaded = splash.loadFile(here('./boot.html'), { query: { lang: appLanguage(state.language, app.getPreferredSystemLanguages()), title: PRODUCT_NAME } });
    firstPaint = afterFirstPaint(loaded, () => splash.executeJavaScript(
      'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))'
    ));
  }

  /* Windows' registered apps are read after the first frame: the initial query spawns three cmd.exe / reg.exe
     processes and competes with window creation and Editor startup. Callers that need the list await it on demand. */

  /* The login shell's environment is read only after the window is up: on Windows it spawns cmd.exe / reg query,
     which competes with window creation and Editor startup (and can be blocked by a locked-down runner). It is
     started beside Editor and merged asynchronously for agents started later. */
  let shellEnvReady;
  const whenShellEnv = () => (shellEnvReady ??= loginShellEnvironment().then((shell) => {
    launched('shell environment read');
    return shell;
  }));
  const appNode = nodeRuntime();

  /* Community: read community-url.txt (the address beside the installed app) and, when it names a local service that
     is not answering, start the bundled one. Without this the person had to launch it by hand after every reboot,
     and the editor showed "现在读不到社区的插件和技能" until they did. The service dies with this process. */
  const communityAddress = applyCommunityUrl();
  /* The window does not wait for the Community service to answer: it comes up beside the window, and the watcher
     below starts it again if it dies. Waiting for it here held the first visible frame back by up to 2 s. */
  const community = { address: communityAddress, node: appNode, log, dataDir: verification?.communityData };
  // The bundled proxy may start another Node process. Give the splash the first paint opportunity.
  void firstPaint.then(() => {
    if (quitting || !win || win.isDestroyed()) return;
    void ensureCommunityService(community).then((service) => {
      if (quitting) stopCommunityService(service.child);
      else communityChild = service.child ?? null;
    }).catch((error) => { log(`community: could not start: ${error?.message ?? error}\n`); });
    /* the service is watched while the app runs: one that died is started again, so the community panels do not stay
       empty until the app is restarted */
    communityWatch = watchCommunityService(community, { isAlive: () => !quitting });
  });

  /* Portable git shipped inside the installer (release.mjs): version history works on a computer with no git
     installed, and the `bobbyfilm` command uses the same program. */
  const ownGit = app.isPackaged && existsSync(join(process.resourcesPath, 'runtime', 'git', 'cmd', 'git.exe'))
    ? join(process.resourcesPath, 'runtime', 'git', 'cmd', 'git.exe') : null;

  const childExtra = {
      BOBBYFILM_HOME: EDITOR_HOME,
      ...(!verification && process.env.BOBBYFILM_OFFLINE_AUDIO ? { BOBBYFILM_OFFLINE_AUDIO: process.env.BOBBYFILM_OFFLINE_AUDIO } : {}),
      /* the app's own user data folder: the batch export queue is saved there (batches.mjs), apart from Editor's home */
      BOBBYFILM_USER_DATA: DATA,
      ...(verification ? { BOBBYFILM_EXPORTS: verification.exports } : {}),
      /* an update replaces the Mac app whole and the Windows installer replaces the shipped templates, so nothing of
         the person's is kept inside the installation (locations.mjs; projects.mjs copies a template out of it before
         opening it) */
      ...(app.isPackaged ? { BOBBYFILM_INSTALL_DIR: mac ? dirname(dirname(process.resourcesPath)) : dirname(process.execPath) } : {}),
      ...(ownGit ? { BOBBYFILM_GIT: ownGit } : {}),
      ...(FLAVOR !== 'release' ? { BOBBYFILM_ACCOUNT_DEVICE: PRODUCT_NAME } : {}),
      ...((IDENTITY.library ?? process.env.BOBBYFILM_LIBRARY) ? { BOBBYFILM_LIBRARY: IDENTITY.library ?? process.env.BOBBYFILM_LIBRARY } : {}),
      /* a flavour with a home of its own still shares the person's library (src/locations.mjs) */
      ...(IDENTITY.sharedHome ? { BOBBYFILM_SHARED_HOME: IDENTITY.sharedHome } : {}),
      /* the app names Editor's home, which would put exports inside it (Editor's rule for a home kept apart): the
         Desktop, where `bobbyfilm` puts them, unless this is a flavour with a home of its own */
      ...(IDENTITY.editorHome || process.env.BOBBYFILM_EXPORTS ? {} : { BOBBYFILM_EXPORTS: app.getPath('desktop') }),
      /* another examples index (a file, to try one), passed through when run from source */
      ...(process.env.BOBBYFILM_EXAMPLES_INDEX ? { BOBBYFILM_EXAMPLES_INDEX: process.env.BOBBYFILM_EXAMPLES_INDEX } : {}),
      /* another Community library catalog (a local build or the preview channel, to try one), passed through when run from source */
      ...(process.env.BOBBYFILM_COMMUNITY_LIBRARY_URL ? { BOBBYFILM_COMMUNITY_LIBRARY_URL: process.env.BOBBYFILM_COMMUNITY_LIBRARY_URL } : {}),
      /* another BobbyFilm service (a local one, to develop it), passed through when run from source */
      ...(process.env.BOBBYFILM_API_URL ? { BOBBYFILM_API_URL: process.env.BOBBYFILM_API_URL } : {}),
      /* the Node the installed app brings, for the Node programs Editor starts: the app itself never runs as Node
         (node-runtime.mjs). From source none is named, and Electron runs as Node */
      ...(appNode.env.ELECTRON_RUN_AS_NODE ? {} : { BOBBYFILM_NODE: appNode.command }),
  };
  /* The login shell's environment is still being read. Build the child env now with the ordinary environment so the
     window can be set up without waiting; the shell's variables are merged in once it answers, just before Editor
     starts (down below, after the window is shown). */
  const env = childEnvironment({ extra: childExtra });

  /* what the installer brings (scripts/release.mjs): ffmpeg and ffprobe, first on the PATH of Editor and of the
     agents' `bobbyfilm` command, and the headless browser Editor and `bobbyfilm` draw pages in. A build without them
     (from source): no ffmpeg on this computer, the app's own goes first on the PATH and is downloaded once the window
     is up (they find it the moment it lands); the browser, Editor downloads the first time (editor-process.mjs) */
  const runtime = app.isPackaged ? join(process.resourcesPath, 'runtime') : null;
  let ownFfmpeg = null, ffmpegHere = null;
  const browsers = runtime && existsSync(join(runtime, 'ms-playwright')) ? { PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright') } : {};
  /* Put the app's own ffmpeg on the child PATH before Editor starts, not only when the login shell answers later:
     otherwise Editor inherits a PATH without it and routes that spawn bare `ffmpeg` fail with ENOENT. */
  const withRuntime = (target) => {
    /* Windows programs inherit `Path`; giving a child both `Path` and `PATH` lets it pick the one without our
       runtime. Keep one `PATH` and put the installer's ffmpeg and git folders ahead of it. */
    for (const key of Object.keys(target)) if (key.toLowerCase() === 'path' && key !== 'PATH') {
      target.PATH ??= target[key];
      delete target[key];
    }
    const extraDirs = [ffmpegHere, ...(ownGit ? [join(dirname(ownGit), '..', 'usr', 'bin'), join(dirname(ownGit), '..', 'mingw64', 'bin'), dirname(ownGit)] : [])].filter(Boolean);
    const current = pathOf(target).split(PATH_SEP).filter(Boolean);
    const merged = [...extraDirs, ...current].filter((p, i, list) => list.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i);
    target.PATH = merged.join(PATH_SEP);
    Object.assign(target, browsers);
    if (ownGit) target.BOBBYFILM_GIT = ownGit;
    if (ownFfmpeg) target.BOBBYFILM_FFMPEG_DIR = ownFfmpeg;
  };
  // Git and the browser location must be inherited at fork. The selected FFmpeg
  // path follows over private IPC before any Editor request can run.
  withRuntime(env);

  // New agents inherit the full login environment once it arrives.
  const mergeShell = (shell) => {
    Object.assign(env, childEnvironment({ ...(shell ? { shell } : {}), extra: childExtra }));
    withRuntime(env);
  };
  let preparingFfmpeg = false;
  async function prepareMedia() {
    launched('media probe started');
    ownFfmpeg = runtime && await ffmpegUsableAsync(join(runtime, 'ffmpeg')) ? join(runtime, 'ffmpeg') : null;
    const needFfmpeg = !ownFfmpeg && !(await ffmpegOnPathAsync(env.PATH)) && ffmpegDownloadable();
    ffmpegHere = ownFfmpeg ?? (needFfmpeg ? ffmpegDir(DATA) : null);
    withRuntime(env);
    launched('runtime environment ready');
    if (needFfmpeg && !(await ffmpegUsableAsync(ffmpegHere)) && !quitting) {
      let shownAt = 0;
      tellFfmpeg({ state: 'downloading', progress: 0 });
      preparingFfmpeg = true;
      void ensureFfmpeg(DATA, {
        onProgress: (progress) => {
          if (ffmpegFound?.state !== 'downloading' || Date.now() - shownAt <= 500) return;
          shownAt = Date.now();
          tellFfmpeg({ state: 'downloading', progress });
        },
      }).then(async () => {
        if (!(await ffmpegOnPathAsync(env.PATH))) throw new Error('The downloaded ffmpeg or ffprobe could not run.');
        preparingFfmpeg = false;
        tellFfmpeg(true);
      }).catch((error) => {
        log(`ffmpeg setup failed: ${error.message}\n`);
        tellFfmpeg({ state: 'failed', message: error.message });
      });
    }
  }
  if (quitting || !win || win.isDestroyed()) return;
  const mediaReady = prepareMedia();
  // Let the utility process import the server while the external version check runs.
  // Do not wire the shell until both the first paint and the runtime path are ready.
  const shellReady = Promise.all([firstPaint, mediaReady]).then(() => {
    if (!quitting && win && !win.isDestroyed()) return wireDesktop(env, browsers, ownGit, ffmpegHere);
  });
  // Read PATH afresh on restart: the login shell can have supplied extra entries by then.
  const getMedia = () => mediaReady.then(() => ({ path: env.PATH, dir: ownFfmpeg }));
  const startEditor = () => runEditor(env, getMedia, shellReady, () => preparingFfmpeg);
  editorRestartsOnExit = editorRestarts({
    start: startEditor,
    onRetry: (wait) => log(`${new Date().toISOString()} Retrying Editor in ${wait / 1000} s\n`),
    onFailure: (error) => {
      const what = `Editor restart failed: ${error.message ?? error}`;
      log(`${new Date().toISOString()} ${what}\n`);
      editorProblem('restart', what, error.code);
    },
  });
  // Observe both failures immediately. Desktop wiring errors still reach the outer startup handler.
  const [, startupFailure] = await Promise.all([shellReady, startEditor().then(() => null, (error) => ({ error }))]);
  if (quitting || !win || win.isDestroyed()) return;
  /* Start the login-shell registry read only after Editor's own process is up. On Windows it spawns cmd.exe /
     reg.exe (and can be blocked by a locked-down runner); starting it beside Editor competed for CPU and delayed
     the first interactive frame. Agents started later still read the shell environment themselves. */
  setTimeout(() => {
    if (quitting) return;
    void whenShellEnv().then(mergeShell).catch(() => {});
    if (windows) void firstWindowsApps();
  }, 3500).unref?.();
  if (startupFailure) {
    const error = startupFailure.error;
    log(`Editor did not start: ${error.stack ?? error}\n`);
    editorProblem('startup', `Editor could not start: ${error.message ?? error}`, error.code);
    hideBoot();
    const v = makeView('failed');
    v.setVisible(true);
    void v.webContents.loadFile(here('./failed.html'), { query: { message: String(error.message ?? error) } });
  }
}

async function wireDesktop(env, browsers, ownGit, ffmpegHere) {
  /* Late modules: the splash frame is already on screen, so compile the heavy chat/agent/connector
     dependency graphs now instead of holding the first visible frame back for them. */
  const [chatIpcMod, connectorsMod, agentsMod, tools] = await Promise.all([
    import('./chat-ipc.mjs'), import('./connectors.mjs'), import('./agents.mjs'), import('./desktop-tools.mjs'),
  ]);
  const {
    gatherAppReport,
    applicationMenuTemplate,
    registerLocalAgentIpc,
    deleteConversation, loadChat, readSessions, saveSessions, saveTurn,
    registerMemoryIpc,
    forkConversation,
    navigationSessions,
    registerSkillsIpc,
    createRoster,
    createBobbyFilmAgent,
    createAgentCatalogs,
    createAgentUpdates,
    agentUsage, forgetAgentUsage,
    installBobbyfilmCommand,
    createBrowser,
    createBrowserDoor,
    driverOf,
  } = tools;
  if (quitting || !win || win.isDestroyed()) return;
  launched('desktop modules ready');
  ({ readPreferences, registerChatIpc, writePreferences } = chatIpcMod);
  ({ createConnectors, registerConnectorsIpc } = connectorsMod);
  ({ AGENTS, checkAgentProgram, closeEverySession, diagnoseAgent, forgetAgentStatus, listAgents, localAgent,
    openAgentInstaller, openAgentUpdate, openAgentSignIn, setChosenPaths, signOutAgent } = agentsMod);

  const syncLayout = () => {
    layout();
    if (!mac && !windows) {
      setTimeout(layout, 50);
      setTimeout(layout, 200);
    }
  };
  win.on('resize', layout);
  win.contentView.on('bounds-changed', layout);
  win.on('maximize', syncLayout);
  win.on('unmaximize', syncLayout);
  /* the taskbar button a turn's notification set flashing (noticeTurn) stops once the window is in front */
  if (!mac) win.on('focus', () => win?.flashFrame(false));
  /* what the pages drew into may be gone: each window's page checked for a picture once it is in front
     (page-presentation createPictureChecks), back from the Dock, the computer awake or unlocked, a screen added or
     taken away (a Mac with two graphics chips may change chip) */
  win.on('focus', () => { if (win) pictureChecks.focused(win); });
  win.on('restore', () => { if (win) pictureChecks.suspect([win], 'window restored'); });
  powerMonitor.on('resume', () => checkEveryPicture('computer awake'));
  powerMonitor.on('unlock-screen', () => checkEveryPicture('screen unlocked'));
  screen.on('display-added', () => checkEveryPicture('screen added'));
  screen.on('display-removed', () => checkEveryPicture('screen taken away'));
  win.on('resized', () => { layout(); saveState(); });
  win.on('moved', saveState);
  /* the main window's pages only: an editor's own window says its own (openBench) */
  const tellFullScreen = (full) => { for (const v of views.values()) if (!v.webContents.isDestroyed()) v.webContents.send('desktop:full-screen', full); };
  win.on('enter-full-screen', () => { syncLayout(); tellFullScreen(true); });
  win.on('leave-full-screen', () => { syncLayout(); tellFullScreen(false); });
  cancelWindowClose = keepWindowOnClose(win, {
    mac, isQuitting: () => quitting, save: saveState,
    /* Windows: × puts it in the notification area once its mark is there (tray.mjs), else minimizes it while at work */
    ...(windows ? {
      toTray: () => tray !== null && closesToTray(process.platform, readPreferences(DATA)), onTray: toldOfTray,
      /* until the person says for good, × asks: kept running there, or quit (the mark hides under the taskbar's ^) */
      chooseOnClose, quit: () => app.quit(),
      shouldMinimize: async () => Boolean(localAgents?.isBusy()) || await editorBusy(),
    } : {}),
  });
  /* the computer shutting down or signing out: nothing held back */
  if (windows) win.on('session-end', () => markQuitting());
  win.on('closed', () => { win = null; views.clear(); browserBounds.clear(); pagePresentation = null; app.quit(); });

  browser = createBrowser({
    window: () => win,
    dataDir: DATA,
    productName: PRODUCT_NAME,
    /* Editor and the agents' doors are the app's own: no page of the web reaches them */
    ownOrigins: () => [...(editor ? [editor.origin] : []), ...agentDoors],
    language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
    /* every page of the project, in whichever window: the one that shows its Browser draws it */
    tell: (projectId, shown) => { for (const page of pagesOfProject(projectId)) page.send('desktop:browser', shown); },
    focusAddress: (projectId, where) => {
      const bench = where && where !== win ? [...benchPages.values()].find((b) => b.window === where && b.projectId === projectId) : null;
      const page = bench ? bench.view.webContents : views.get(tabs?.byProject(projectId)?.id ?? '')?.webContents;
      if (!page || page.isDestroyed()) return;
      page.focus();
      page.send('desktop:browser:focus-address');
    },
    log,
  });

  ipcMain.on('desktop:theme', (event, next) => { if (fromPage(event)) setTheme(next); });
  /* the page was zoomed (View → Zoom In / Out): the window's buttons stay in its top bar, which grows or shrinks
     with it, as a code editor's do (titlebar.mjs); Zoom Out stops where the bar still holds them. Its zoom is read
     here, not taken from the page */
  ipcMain.on('desktop:zoom', (event) => {
    if (!fromPage(event) || !win || win.isDestroyed()) return;
    const page = event.sender;
    if (page.getZoomLevel() < MIN_ZOOM_LEVEL - 1e-6) { page.setZoomLevel(MIN_ZOOM_LEVEL); return; }
    const zoom = page.getZoomFactor();
    /* an editor's own window: its own buttons */
    const bench = benchOf(page);
    if (bench) {
      if (!(zoom > 0) || bench.window.isDestroyed()) return;
      if (mac) bench.window.setWindowButtonPosition?.(macButtonsAt(zoom));
      if (windows) bench.window.setTitleBarOverlay?.({ ...overlayColours(theme), height: windowsButtonsHeight(zoom) });
      placeBenchBrowser(bench);
      return;
    }
    if (!(zoom > 0) || zoom === titlebarZoom) return;
    titlebarZoom = zoom;
    if (mac) win.setWindowButtonPosition?.(macButtonsAt(zoom));
    if (windows) win.setTitleBarOverlay?.(overlayColours(theme));
    placeBrowser();
  });
  /* the page's language, kept for what the app shows before a page is up (the update installed at launch), and
     the menu bar's (showMenu) */
  let menuLanguage = null;
  ipcMain.on('desktop:language', (event, next) => {
    if (!fromPage(event) || typeof next !== 'string' || next === state.language) return;
    state = { ...state, language: next.slice(0, 20) };
    try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
    showMenu();
    showTray();
  });
  /* the page is up and takes the link that opened the app, if one did (deep-links.mjs) */
  ipcMain.handle('desktop:take-link', (event) => (fromPage(event) ? links.take() : null));
  ipcMain.handle('desktop:hello', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    /* the page is up: an update that got here took (update-recovery.mjs) */
    markHealthy(DATA, app.getVersion());
    return { flavor: FLAVOR, version: app.getVersion(), ffmpeg: ffmpegFound, update: updates?.snapshot() ?? null, chatOpen: state.chatOpen, chatWidth: state.chatWidth, chatMin: CHAT_MIN, editorMin: EDITOR_MIN, fullScreen: Boolean((benchOf(event.sender)?.window ?? win)?.isFullScreen()) };
  });
  /* the chat's column as the person left it (the page sizes it; the window keeps it for next time) */
  ipcMain.on('desktop:layout', (event, next) => {
    if (!fromPage(event) || !next || typeof next !== 'object') return;
    const width = Number(next.chatWidth);
    state = { ...state, chatOpen: next.chatOpen === true, ...(Number.isFinite(width) ? { chatWidth: Math.max(CHAT_MIN, Math.round(width)) } : {}) };
    saveState();
  });
  /* the chat's record of each project (in the project's .bobbyfilm/chat and .bobbyfilm/logs) and the app's own preferences */
  registerChatIpc(ipcMain, {
    trusted: fromPage,
    projects: async () => { const { projects } = await editorApi(ALL_PROJECTS); return projects.filter((p) => !projectGone(projects, p.id)).map((p) => p.path); },
    dataDir: DATA,
    reveal: (path) => shell.showItemInFolder(path),
    trash: (path) => shell.trashItem(path),
    tell: (channel, value) => broadcast(channel, value),
    log,
    /* the project's turns, kept by Editor in its history (history-turns.mjs) */
    turns: {
      keep: async (dir, turnId, body) => editorApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}`, 'POST', body),
      undo: async (dir, turnId) => editorApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}/undo`, 'POST'),
      list: async (dir) => (await editorApi(`${await projectApi(dir)}/history/turns`)).turns,
      /* who writes what while it runs (turn-journal.mjs): from its start, to its end with nothing kept */
      start: async (dir, turnId, session) => editorApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}/start`, 'POST', session ? { session } : {}),
      end: async (dir, turnId) => editorApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}/end`, 'POST', {}),
    },
  });
  /* the tabs, drawn by each page in Editor's top bar: asked for, and told of every change (tellTabs) */
  const tabHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(tabOf(event.sender), opts ?? {});
  });
  const navigationProject = async projectId => {
    const { projects } = await editorApi(ALL_PROJECTS);
    const project = projects.find(p => p.id === projectId);
    if (!project || projectGone(projects, projectId)) throw new Error('Project is unavailable.');
    return project;
  };
  /* each open project's conversations as its page's chat has them (an agent working in one, one waiting on the person,
     one unread), fresher than the record on disk: the other tabs' sidebars read it, told each time it changes. A page
     gone takes its own with it */
  const publishedChats = new Map();
  const watchedPages = new Set();
  const toldChats = (projectId, except) => {
    for (const view of views.values()) if (!view.webContents.isDestroyed() && view.webContents !== except) view.webContents.send('desktop:conversations:changed', { projectId });
  };
  // Same-project switches stay inside the chat. Ask before rendering, while it can still signal us.
  ipcMain.on('desktop:conversations:switching', (event) => {
    if (fromPage(event) && activeView()?.webContents === event.sender) pictureChecks.suspect([win], 'conversation changed');
  });
  ipcMain.on('desktop:conversations:publish', (event, { projectId, list } = {}) => {
    if (!fromPage(event) || typeof projectId !== 'string' || !projectId) return;
    const page = event.sender;
    if (list && typeof list === 'object' && Array.isArray(list.sessions)) publishedChats.set(projectId, { page: page.id, list });
    else if (publishedChats.get(projectId)?.page === page.id) publishedChats.delete(projectId);
    else return;
    if (!watchedPages.has(page.id)) {
      const id = page.id;
      watchedPages.add(id);
      page.once('destroyed', () => {
        watchedPages.delete(id);
        for (const [project, kept] of publishedChats) if (kept.page === id) { publishedChats.delete(project); toldChats(project); }
      });
    }
    toldChats(projectId, page);
  });
  const listConversations = project => {
    const published = publishedChats.get(project.id);
    if (published) return published.list;
    /* a list that cannot be read now (chat-store.mjs readList) shows none here; it is not written, and read next time */
    let kept = { sessions: [], last: null };
    try { kept = readSessions(project.path); } catch (e) { log(`desktop:conversations:list: ${e.message}\n`); }
    return navigationSessions(kept.sessions, kept.last);
  };
  tabHandle('desktop:conversations:list', async (_self, { projectId }) => listConversations(await navigationProject(projectId)));
  tabHandle('desktop:conversations:list-many', async (_self, { projectIds }) => {
    if (!Array.isArray(projectIds) || !projectIds.length) return {};
    const requested = new Set(projectIds);
    const { projects } = await editorApi(ALL_PROJECTS);
    return Object.fromEntries(projects.filter(project => requested.has(project.id) && !project.missing)
      .map(project => [project.id, listConversations(project)]));
  });
  /* a conversation changed from a sidebar: by the chat that holds it when its project is open in a tab, else on disk.
     Deleted, it is that alone: its files to the system's trash (chat-store.mjs deleteConversation), it off the list.
     Forked (`fork`: the new one's title), it is that alone too: a new conversation with what was said in it so far */
  tabHandle('desktop:conversations:edit', async (_self, { projectId, sessionId, edit }) => {
    if (typeof sessionId !== 'string' || !sessionId || !edit || typeof edit !== 'object') return false;
    const change = edit.deleted === true ? { deleted: true }
      : typeof edit.fork === 'string' && edit.fork.trim() ? { fork: edit.fork.trim().slice(0, 200) } : {
        ...(typeof edit.title === 'string' && edit.title.trim() ? { title: edit.title.trim().slice(0, 200) } : {}),
        ...(typeof edit.pinned === 'boolean' ? { pinned: edit.pinned } : {}),
        ...(typeof edit.archived === 'boolean' ? { archived: edit.archived } : {}),
        ...(typeof edit.unread === 'boolean' ? { unread: edit.unread } : {}),
      };
    if (!Object.keys(change).length) return false;
    const project = await navigationProject(projectId);
    const open = tabs?.list().find(tab => tab.projectId === project.id);
    const view = open && views.get(open.id);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.send('desktop:conversations:edit', { projectId: project.id, sessionId, edit: change });
      return true;
    }
    const kept = readSessions(project.path);
    if (!kept.sessions.some(session => session.id === sessionId)) return false;
    if (change.deleted) {
      /* a turn still running in the folder (its tab just closed) may be this conversation's, its log still written */
      const norm = (/** @type {string} */ p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
      if ((localAgents?.working() ?? []).some(folder => norm(folder) === norm(project.path))) return false;
      const done = await deleteConversation(project.path, sessionId, path => shell.trashItem(path));
      if (!done.ok) log(`desktop:conversations:edit: not taken by the trash: ${done.failed.join(', ')}\n`);
      toldChats(project.id);
      return true;
    }
    if (change.fork) {
      const chat = loadChat(project.path);
      const session = chat.sessions.find(one => one.id === sessionId);
      const now = new Date().toISOString();
      const forked = forkConversation(session, chat.turns, { id: `s${Date.now().toString(36)}${randomBytes(3).toString('hex')}`, title: change.fork, now });
      for (const entry of forked.turns) saveTurn(project.path, entry);
      saveSessions(project.path, { last: chat.last, sessions: [forked.session, ...chat.sessions] });
      toldChats(project.id);
      return true;
    }
    saveSessions(project.path, { last: kept.last, sessions: kept.sessions.map(session => session.id === sessionId ? { ...session, ...change } : session) });
    toldChats(project.id);
    return true;
  });
  /* P1: the home entries plugins declared themselves (src/plugins.mjs homeEntries); none declared means none shown */
  tabHandle('desktop:plugins:home', () => plugins.homeEntries());
  /* `message`: a new conversation's first message (one begun where no project was open: the chat at home), told to the
     project's page with the conversation, whose chat sends it as it opens */
  tabHandle('desktop:conversations:open', async (_self, { projectId, sessionId, message, draft }) => {
    if (!tabs || (sessionId !== null && typeof sessionId !== 'string')) return false;
    /* a new conversation opens either sending its first message, or with a draft to edit (sent only when the person sends it) */
    const first = sessionId !== null ? {}
      : typeof message === 'string' && message.trim() ? { message: message.slice(0, 100_000) }
        : typeof draft === 'string' && draft.trim() ? { draft: draft.slice(0, 100_000) } : {};
    const project = await navigationProject(projectId);
    const target = tabs.open({ projectId: project.id, title: project.name });
    /* the conversation asked for is the one the page shows as it comes to the front, never the one it showed before for
       a moment: told first to a page that is up (it changes while it is made ready under the page in front), and, for
       one that is not, kept as the one shown last, which its chat opens on */
    const page = views.get(target.id)?.webContents;
    const up = Boolean(page && !page.isDestroyed() && !page.isLoading() && page.getURL().includes(`/projects/${project.id}`));
    if (up) page.send('desktop:conversations:select', { projectId, sessionId, ...first });
    else if (sessionId) {
      try {
        const kept = readSessions(project.path);
        if (kept.sessions.some(session => session.id === sessionId) && kept.last !== sessionId) saveSessions(project.path, { ...kept, last: sessionId });
      } catch { /* told once it is shown, below */ }
    }
    let told = false;
    const tell = () => {
      const contents = views.get(target.id)?.webContents;
      if (told || !contents || contents.isDestroyed()) return;
      told = true;
      contents.send('desktop:conversations:select', { projectId, sessionId, ...first });
    };
    const before = views.get(target.id);
    const shown = showTab(target.id);
    /* a page made for it now is told as soon as its document is there (its chat takes it once it has read its record,
       shell/bridge pendingConversation), so the conversation its chat opens is that one, a new one too; told only once
       in front, it drew the one before and then changed */
    const made = !up && !before ? views.get(target.id)?.webContents : null;
    if (made && !made.isDestroyed()) made.once('did-finish-load', () => { if (views.get(target.id)?.webContents === made) tell(); });
    if (!await shown || tabs.activeId() !== target.id) return false;
    if (!up) tell();
    return true;
  });
  tabHandle('desktop:tabs:list', (self) => ({ self, tabs: tabs?.list() ?? [], offSidebar: tabs?.offSidebar() ?? [] }));
  tabHandle('desktop:tabs:new', (_self, { projectId }) => { newTab(projectId); return { ok: true }; });
  tabHandle('desktop:tabs:show', (_self, { id }) => { showTab(String(id)); return { ok: true }; });
  tabHandle('desktop:tabs:close', (self, { id }) => { void closeTab(typeof id === 'string' ? id : self); return { ok: true }; });
  tabHandle('desktop:tabs:remove-from-sidebar', (_self, { projectId }) => {
    if (!tabs || typeof projectId !== 'string' || !projectId) return;
    const tab = tabs.byProject(projectId);
    /* A working tab is removed only once the person confirms closing it. */
    if (tab) return closeTab(tab.id);
    tabs.hideFromSidebar(projectId);
    tellTabs();
  });
  tabHandle('desktop:tabs:move', (_self, { id, index }) => { if (tabs?.move(String(id), Number(index))) tellTabs(); return { ok: true }; });
  /* what a page shows now: its project's title, an export's progress; or its project gone */
  tabHandle('desktop:tabs:report', (self, { title, exporting, exportStage, generating, gone }) => {
    if (!tabs) return { ok: false };
    /* its project gone (deleted, in this page or another; its folder gone): its tab closes, without asking. Asked of
       Editor first: a tab closed stops its agent, and a project with a file gone is not gone (tabs.mjs projectGone) */
    if (gone === true) {
      const tab = tabs.get(self);
      if (tab) {
        void editorApi(ALL_PROJECTS).then(({ projects }) => { if (projectGone(projects, tab.projectId)) projectsGone([tab.projectId]); }, () => {});
      }
      return { ok: true };
    }
    tabs.report(self, {
      ...(typeof title === 'string' ? { title: title.slice(0, 200) } : {}),
      ...(exporting !== undefined ? { exporting: Number.isFinite(exporting) ? exporting : null } : {}),
      ...(exportStage !== undefined ? { exportStage: typeof exportStage === 'string' ? exportStage.slice(0, 120) : null } : {}),
      ...(typeof generating === 'boolean' ? { generating } : {}),
    });
    tellTabs();
    return { ok: true };
  });
  /* projects this page deleted or took off the list: their tabs close together (projectsGone) */
  tabHandle('desktop:tabs:gone', (_self, { projectIds }) => {
    if (Array.isArray(projectIds)) projectsGone(projectIds.filter((id) => typeof id === 'string'));
    return { ok: true };
  });
  /* another tab's project renamed from this page's tabs: its title, also while that tab has no page to say it */
  tabHandle('desktop:tabs:retitle', (_self, { id, title }) => {
    if (typeof title === 'string' && tabs?.report(String(id), { title: title.slice(0, 200) })) tellTabs();
    return { ok: true };
  });
  /* Editor's "open this project", heard by each page: settled once here */
  tabHandle('desktop:tabs:open', (_self, { to }) => { openInTabs(to); return { ok: true }; });
  /* the editors in windows of their own (openBench): a page of the main window takes one of its project's workbenches
     out into one (any, by the name its plugin gives it: the app tells none apart), shows it, or tells it what the chat
     points at; an editor's page goes back, comes to the front, names its window, tells the chat what it points at */
  const PAGE_ID = /^[\w-]{1,200}$/;
  const benchHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(event.sender, opts ?? {});
  });
  benchHandle('desktop:windows:list', () => benches.list());
  benchHandle('desktop:windows:open', (sender, { projectId, page, workbench, at }) => {
    const own = tabs?.get(tabOf(sender) ?? '')?.projectId;
    if (!own || own !== projectId || typeof workbench !== 'string' || !WORKBENCH_NAME.test(workbench)) return { ok: false };
    const point = at && typeof at === 'object' && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: Number(at.x), y: Number(at.y) } : null;
    return { ok: openBench({ projectId, page: typeof page === 'string' && PAGE_ID.test(page) ? page : projectId, workbench, at: point }) };
  });
  benchHandle('desktop:windows:show', (_sender, { projectId, workbench }) => {
    const bench = benchPages.get(benchKey(String(projectId), String(workbench)));
    if (bench) showBench(bench);
    return { ok: Boolean(bench) };
  });
  benchHandle('desktop:windows:dock', (sender) => {
    const bench = benchOf(sender);
    if (bench) void dockBench(bench);
    return { ok: Boolean(bench) };
  });
  benchHandle('desktop:windows:raise', (sender) => {
    const bench = benchOf(sender);
    if (bench && !bench.window.isDestroyed()) { if (bench.window.isMinimized()) bench.window.restore(); bench.window.moveTop(); }
    return { ok: Boolean(bench) };
  });
  ipcMain.on('desktop:windows:title', (event, text) => {
    const bench = fromPage(event) ? benchOf(event.sender) : null;
    if (bench && !bench.window.isDestroyed() && typeof text === 'string') bench.window.setTitle(text.slice(0, 200) || PRODUCT_NAME);
  });
  /* `hello`: an editor's window just up, asking for the chat's turns and aim as they are now */
  const TO_CHAT = new Set(['refer', 'unrefer', 'selection', 'hover', 'ask', 'skill', 'part-ask', 'hello']);
  ipcMain.on('desktop:windows:to-chat', (event, message) => {
    const bench = fromPage(event) ? benchOf(event.sender) : null;
    if (bench && message && typeof message === 'object' && TO_CHAT.has(message.kind)) void toChatOf(bench, message.kind, message.value);
  });
  /* what the chat points at, for the editors of its project in windows of their own (each shows what is its own) */
  ipcMain.on('desktop:windows:to-editor', (event, message) => {
    if (!fromPage(event) || !message || typeof message !== 'object' || typeof message.kind !== 'string' || message.kind === 'command') return;
    const projectId = tabs?.get(tabOf(event.sender) ?? '')?.projectId;
    if (!projectId) return;
    for (const b of benchPages.values()) {
      if (b.projectId === projectId && !b.view.webContents.isDestroyed()) b.view.webContents.send('desktop:windows:editor', { kind: message.kind, value: message.value });
    }
  });
  /* a link of an editor in a window of its own that another workbench shows: shown in the main window, in front */
  ipcMain.on('desktop:windows:to-main', (event, message) => {
    const bench = fromPage(event) ? benchOf(event.sender) : null;
    const command = message && typeof message === 'object' ? message.command : null;
    if (!bench || !command || command.type !== 'open' || typeof command.link !== 'string') return;
    const tab = tabs?.byProject(bench.projectId);
    if (!tab) return;
    void Promise.resolve(showTab(tab.id)).then(() => {
      focusWindow();
      views.get(tab.id)?.webContents.send('desktop:windows:editor', { kind: 'command', value: { type: 'open', link: command.link.slice(0, 4000) } });
    });
  });
  /* the browser (browser.mjs), asked for by a project's page (its Browser workbench), in the main window or in one of
     its own: that project's tabs only */
  const browserHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    const page = pageOf(event.sender);
    if (!browser || !page?.projectId) throw new Error('no project here');
    return fn(page.projectId, opts ?? {}, page);
  });
  const tabId = (opts) => (typeof opts.id === 'string' ? opts.id : null);
  browserHandle('desktop:browser:state', (projectId) => browser.state(projectId));
  browserHandle('desktop:browser:open', (projectId, { text }) => browser.open(projectId, typeof text === 'string' ? text.slice(0, 4000) : null));
  browserHandle('desktop:browser:go', (projectId, opts) => browser.go(projectId, tabId(opts), String(opts.text ?? '').slice(0, 4000)));
  browserHandle('desktop:browser:close', (projectId, opts) => { const id = tabId(opts); if (id) browser.close(projectId, id); return { ok: true }; });
  browserHandle('desktop:browser:select', (projectId, opts) => { const id = tabId(opts); if (id) browser.select(projectId, id); return { ok: true }; });
  browserHandle('desktop:browser:back', (projectId, opts) => { browser.back(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:forward', (projectId, opts) => { browser.forward(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:reload', (projectId, opts) => { browser.reload(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:stop', (projectId, opts) => { browser.stop(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:focus', (projectId) => { browser.focus(projectId); return { ok: true }; });
  /* bookmarks: the person's, every project's new tab shows them (browser.mjs) */
  browserHandle('desktop:browser:bookmark', (projectId, opts) => { browser.bookmark(projectId, tabId(opts), opts.on !== false); return { ok: true }; });
  browserHandle('desktop:browser:unbookmark', (_projectId, opts) => { if (typeof opts.url === 'string') browser.unbookmark(opts.url.slice(0, 2000)); return { ok: true }; });
  /* the person takes a tab an agent drives over, or hands it back (browser-door.mjs refuses the agent's actions on it) */
  browserHandle('desktop:browser:take-over', (projectId, opts) => { const id = tabId(opts); if (id) browser.takeOver(projectId, id, opts.held !== false); return { ok: true }; });
  /* where this page shows it, in its window (null: nowhere): taken up at once when this page is the one in front (an
     editor's own window has only its one) */
  browserHandle('desktop:browser:place', (_projectId, { bounds }, page) => {
    const b = bounds && typeof bounds === 'object' ? { x: Number(bounds.x), y: Number(bounds.y), width: Number(bounds.width), height: Number(bounds.height) } : null;
    const at = b && Object.values(b).every((n) => Number.isFinite(n)) ? b : null;
    if (page.bench) { page.bench.browserAt = at; placeBenchBrowser(page.bench); return { ok: true }; }
    if (at) browserBounds.set(page.tab, at);
    else browserBounds.delete(page.tab);
    if (pagePresentation?.currentId() === page.tab) placeBrowser();
    return { ok: true };
  });
  /* a tab left behind long enough lets its page go; it comes back when shown */
  setInterval(() => { for (const id of tabs?.idle(IDLE_PAGE_MS, KEEP_PAGES) ?? []) dropView(id); }, 60_000).unref?.();

  /* the agents: Editor's home and library go with them, so the `bobbyfilm` they run finds this window's Editor */
  /* the person's own skills: Skills/ beside this app's projects (~/Movies/BobbyFilm/Skills), as its `bobbyfilm` finds them */
  /* which official skills are installed and which skills are off: the prefs.json every BobbyFilm here shares (bobbyfilm/skills usableSkills) */
  const prefsHome = env.BOBBYFILM_SHARED_HOME || env.BOBBYFILM_HOME;
  const mySkills = process.env.BOBBYFILM_SKILLS || (env.BOBBYFILM_LIBRARY ? join(dirname(env.BOBBYFILM_LIBRARY), 'Skills') : (await import('bobbyfilm/skills')).mySkillsDir());
  /* every connector there is (bobbyfilm/connectors: a plugin with an mcp.json, BobbyFilm's, the Community's or the
     person's own), by its first remote server */
  const connectorList = await import('bobbyfilm/connectors');
  /* read again at most every two seconds (each agent's request asks), and at once for an id not among them (one just
     installed or added) */
  let connectorDefs = { at: 0, list: /** @type {import('./connectors.mjs').ConnectorDef[]} */ ([]) };
  const connectors = createConnectors({
    dataDir: DATA, seal, unseal, log: (line) => log(`${line}\n`),
    openExternal: (url) => openWeb(url),
    defs: ({ fresh = false } = {}) => {
      if (fresh || Date.now() - connectorDefs.at > 2_000) {
        connectorDefs = { at: Date.now(), list: connectorList.listConnectors({ home: prefsHome, mine: mySkills })
          .map(({ id, title, url, headers, asks, local }) => ({ id, title, ...(local ? { local } : { url, ...(headers ? { headers } : {}), ...(asks ? { asks } : {}) }) })) };
      }
      return connectorDefs.list;
    },
    onChange: () => { void connectors.states().then((states) => broadcast('desktop:connectors', states)); },
    /* a tool that may change something in the service: the person says first, whatever the agent */
    confirm: async ({ title, toolTitle, input }) => {
      const words = CONNECTOR_ASK[appLanguage(state.language, app.getPreferredSystemLanguages())] ?? CONNECTOR_ASK.en;
      const fill = (text) => text.replaceAll('{name}', title).replaceAll('{tool}', toolTitle);
      const shown = JSON.stringify(input, null, 1);
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', title: PRODUCT_NAME, message: fill(words.message),
        detail: `${fill(words.detail)}${shown && shown !== '{}' ? `\n\n${shown.length > 700 ? `${shown.slice(0, 700)}…` : shown}` : ''}`,
        buttons: [words.once, words.always, words.no], defaultId: 0, cancelId: 2, noLink: true,
      });
      return response === 0 ? 'once' : response === 1 ? 'always' : 'no';
    },
    /* a connector on this computer: its program runs with what a terminal's would (the login shell's PATH: uv, Homebrew) */
    env: () => env,
    /* and runs only once the person said yes, to what its entry says the agent may do in the app */
    confirmLocal: async ({ app: name, consent, command, installs }) => {
      const language = appLanguage(state.language, app.getPreferredSystemLanguages());
      const words = CONNECTOR_LOCAL[language] ?? CONNECTOR_LOCAL.en;
      const fill = (text) => text.replaceAll('{app}', name).replaceAll('{command}', command.length > 400 ? `${command.slice(0, 400)}…` : command);
      const said = consent?.[language] ?? consent?.en;
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', title: PRODUCT_NAME, message: fill(words.message),
        detail: [said ?? `${fill(words.detail)}\n\n${fill(words.command)}`, installs ? words.installs.replaceAll('{need}', installs) : ''].filter(Boolean).join('\n\n'),
        buttons: [words.yes, words.no], defaultId: 0, cancelId: 1, noLink: true,
      });
      return response === 0;
    },
  });
  app.on('will-quit', () => { void connectors.close(); });
  /* the agents' way to their project's tabs (browser-door.mjs): while the Browser plugin is on, as its workbench is */
  const plugins = await import('bobbyfilm/plugins');
  const browserOn = () => { try { return plugins.pluginStates(prefsHome).some((p) => p.id === 'browser' && p.on); } catch { return false; } };
  const door = createBrowserDoor({
    browser,
    driverOf,
    /* the Browser workbench brought up in the project's page, where the tab the agent drives is in front */
    show: (projectId) => {
      const page = views.get(tabs?.byProject(projectId)?.id ?? '')?.webContents;
      if (page && !page.isDestroyed()) page.send('desktop:browser:show', { projectId });
    },
    may: () => (browserOn() ? null : 'The browser is not on in BobbyFilm: the person gets the Browser plugin, or turns it on, from its page in the Community (Community › Plugins). Ask them to, if you need it.'),
    askToSend: (ask) => browser?.askToSend(ask) ?? Promise.resolve(false),
    log: (line) => log(`${line}\n`),
  });
  browserDoor = door;
  app.on('will-quit', () => { void door.close(); });
  /**
   * The door of the project of the page that started a session, for that agent and its conversation (each drives its own tab): where its `bobbyfilm browser …`
   * commands go. Given while the Browser is off too, which the door answers (`may`), so a plugin turned on during a
   * conversation works in it at once.
   */
  const browserDoorFor = async (/** @type {import('electron').WebContents} */ sender, /** @type {string} */ agent, /** @type {string | undefined} */ conversation) => {
    const projectId = tabs?.get(tabOf(sender) ?? '')?.projectId;
    if (!projectId) return null;
    const given = await door.doorFor(projectId, AGENTS[agent]?.label ?? (agent === 'bobbyfilm' || agent === 'byok' ? 'BobbyFilm' : agent), conversation);
    agentDoors.add(new URL(given.url).origin);
    return given;
  };
  /* the bench (bench/browser-agent.test.mjs) reaches a project's door as an agent's session is given it */
  if (FLAVOR === 'bench') {
    Object.assign(globalThis, { benchBrowserDoor: async (/** @type {string} */ projectId, /** @type {string} */ agent) => {
      const given = await door.doorFor(projectId, agent);
      agentDoors.add(new URL(given.url).origin);
      return given;
    } });
  }
  localAgents = registerLocalAgentIpc(ipcMain, {
    trusted: fromPage,
    log,
    /* Editor refuses to delete a project an agent is working in */
    onWorking: tellWorking,
    /* a tab says when its agent waits for the person's answer */
    onAsking: (folders) => void tellTabsWorking({ asking: folders }),
    /* a turn done, stopped or waiting, told by the system while the window is not in front */
    onTurn: (turn) => void noticeTurn(turn),
    onConnectionResult: (id, error) => roster?.recordConnectionResult(id, error),
    isAgentUpdating: (id) => agentUpdates?.state(id).status === 'updating',
    /* the files a turn's agent changes with its tools, said to Editor (turn-journal.mjs): who wrote what, when two
       conversations change one project at once */
    onTouch: ({ cwd, turnId, paths, call, ends, at }) => {
      void projectApi(cwd).then((api) => editorApi(`${api}/history/turns/${encodeURIComponent(turnId)}/touch`, 'POST', { paths, call, ends, at })).catch(() => {});
    },
    /* the `bobbyfilm` command first (with the app's ffmpeg and browser in it); the app's ffmpeg last, for a computer
       that has none of its own: the person's own ffmpeg and browsers are what the agent's commands use */
    binDir: installBobbyfilmCommand(DATA, { ffmpeg: ffmpegHere, env: {
      ...browsers,
      ...(ownGit ? { BOBBYFILM_GIT: ownGit } : {}),
      ...(env.BOBBYFILM_INSTALL_DIR ? { BOBBYFILM_INSTALL_DIR: env.BOBBYFILM_INSTALL_DIR } : {}),
    } }),
    fallbackDir: ffmpegHere,
    env: {
      BOBBYFILM_HOME: env.BOBBYFILM_HOME,
      ...(env.BOBBYFILM_INSTALL_DIR ? { BOBBYFILM_INSTALL_DIR: env.BOBBYFILM_INSTALL_DIR } : {}),
      ...(env.BOBBYFILM_API_URL ? { BOBBYFILM_API_URL: env.BOBBYFILM_API_URL } : {}),
      ...(env.BOBBYFILM_LIBRARY ? { BOBBYFILM_LIBRARY: env.BOBBYFILM_LIBRARY } : {}),
      ...(env.BOBBYFILM_SHARED_HOME ? { BOBBYFILM_SHARED_HOME: env.BOBBYFILM_SHARED_HOME } : {}),
    },
    harness: async (id) => roster?.harness(id) ?? null,
    /* Developer mode: an agent whose own record lacks what its model got logs it here (agent-logs.mjs) */
    logDir: () => (readPreferences(DATA).developer ? join(DATA, 'agent-logs') : null),
    /* each session's skills: its maker's, BobbyFilm's, and of the person's own those let in (agent-skills.mjs) */
    skills: { dataDir: DATA, mine: mySkills, prefsHome, connectorsFor: async (servers) => {
      const doors = await connectors.forSession(servers);
      for (const door of doors) { try { agentDoors.add(new URL(door.url).origin); } catch { /* no address */ } }
      return doors;
    }, browserDoorFor },
  });
  /* the connectors: signed in here once, reached by every agent at their doors (connectors.mjs) */
  registerConnectorsIpc(ipcMain, connectors, { trusted: fromPage, log, add: (given) => {
    const added = connectorList.addConnector(given, { mine: mySkills });
    void connectors.states().then((states) => broadcast('desktop:connectors', states));
    return added;
  } });
  /* the composer's Skills button */
  registerSkillsIpc(ipcMain, {
    trusted: fromPage,
    projects: async () => { const { projects } = await editorApi(ALL_PROJECTS); return projects.filter((p) => !projectGone(projects, p.id)).map((p) => p.path); },
    dataDir: DATA,
    mine: mySkills,
    prefsHome,
    oldMine: join(env.BOBBYFILM_HOME, 'skills'),
    reveal: (path) => { void shell.openPath(path); },
    pickFolder: (words) => pickFolder(words),
    refreshSkills: (agent) => localAgents?.refreshSkills(agent),
    log,
  });
  /* Settings → Agents (in Editor's page) and the chat's agent menu: one roster, both told of every change */
  const bobbyfilmAgent = createBobbyFilmAgent({
    dataDir: DATA,
    readAccount: (options) => editor.readAccount(options),
    /* `add`: the account in use stays signed in beside the new one (Switch account in Settings → Agents) */
    signIn: (options) => editorApi('/api/providers/bobbyfilm/sign-in', 'POST', options?.add ? { add: true } : undefined),
    cancelSignIn: () => editorApi('/api/providers/bobbyfilm/sign-in/cancel', 'POST'),
    signOut: () => editorApi('/api/providers/bobbyfilm/key', 'DELETE'),
    closeSessions: () => localAgents?.closeAgent('bobbyfilm'),
    refreshSessions: () => localAgents?.refreshSkills('bobbyfilm'),
    onChange: () => { if (roster) broadcast('desktop:agents', roster.list()); },
  });
  // Services and Agents may both change the account. Read the shared state even when its settings page is closed.
  setInterval(() => { void bobbyfilmAgent.refresh(); }, 2000).unref();
  agentCatalogs = createAgentCatalogs({
    dataDir: DATA,
    openSession: (id, onOptions) => localAgents.openProbeSession(id, onOptions),
    onUpdated: (id) => localAgents.refreshSkills(id),
    onChange: () => { if (roster) broadcast('desktop:agents', roster.list()); },
  });
  setInterval(() => agentCatalogs.refreshDue(), 30_000).unref();
  roster = createRoster({
    bobbyfilm: bobbyfilmAgent,
    dataDir: DATA,
    catalog: (id) => agentCatalogs.state(id),
    updateState: (id) => agentUpdates?.state(id),
    localAgents: listAgents,
    localAgent,
    openSignIn: (id) => openAgentSignIn(id, { track: true }),
    /* Switch account: its own sign-out, with no window, before its sign-in */
    signOut: signOutAgent,
    /* an agent's official installer, in a terminal window, once the person agreed to it in Settings → Agents */
    openInstaller: openAgentInstaller,
    /* sessions closed on connecting, disconnecting and switching account: the next look at its usage is for whichever
       account is used now */
    closeSessions: (id) => { forgetAgentUsage(id); localAgents?.closeAgent(id); },
    resetAgent: (id) => { forgetAgentStatus(id); forgetAgentUsage(id); localAgents?.refreshSkills(id); },
    seal,
    unseal,
    onChange: (list) => { agentCatalogs.sync(list); agentUpdates?.sync(list); broadcast('desktop:agents', roster?.list() ?? list); },
    /* the program the person points at, for an agent not found where it is looked for */
    usePaths: setChosenPaths,
    pickProgram: async (_id, words) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, programDialogOptions(words));
      return canceled || !filePaths[0] ? null : filePaths[0];
    },
    checkProgram: checkAgentProgram,
    diagnose: (id) => diagnoseAgent(id, { appVersion: app.getVersion() }),
  });
  agentUpdates = createAgentUpdates({
    dataDir: DATA, appVersion: app.getVersion(),
    getAgents: () => roster.list(), readVersion: checkAgentProgram,
    onChange: () => broadcast('desktop:agents', roster.list()),
    onUpdated: async (id) => { await roster.recheck(id); agentCatalogs.refresh(id, { fresh: true }); },
    isBusy: (id) => localAgents?.isAgentBusy(id) ?? false,
    openCommand: openAgentUpdate, openLink: (url) => openWeb(url),
    openDesktop: () => updates?.manualCheck?.(menuLanguage),
  });
  if (!verification) agentUpdates.start();
  const agentHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(opts ?? {});
  });
  agentHandle('desktop:agents:list', () => { void roster.refresh(); return roster.list(); });
  agentHandle('desktop:agents:refresh', () => roster.recheck());
  agentHandle('desktop:agents:connect', ({ id }) => roster.connect(String(id)));
  agentHandle('desktop:agents:cancel-sign-in', async ({ id }) => (await roster.cancelSignIn(String(id))) ?? { ok: true });
  agentHandle('desktop:agents:disconnect', async ({ id }) => (await roster.disconnect(String(id))) ?? { ok: true });
  agentHandle('desktop:agents:switch-account', ({ id }) => roster.switchAccount(String(id)));
  /* what is left of Claude Code's and Codex's plan, on BobbyFilm's sign-in (agent-usage.mjs); null when it can't say */
  agentHandle('desktop:agents:usage', ({ id, fresh }) => agentUsage(String(id), { fresh: fresh === true }));
  agentHandle('desktop:agents:locate', ({ id, words }) => roster.locate(String(id), words));
  agentHandle('desktop:agents:automatic', ({ id }) => roster.useAutomatic(String(id)));
  agentHandle('desktop:agents:install', ({ id }) => roster.install(String(id)));
  agentHandle('desktop:agents:diagnose', ({ id }) => roster.diagnose(String(id)));
  agentHandle('desktop:agents:update-check', async ({ id }) => {
    if (!id || id === 'bobbyfilm' || id === 'byok') void updates?.check();
    if (id) await agentUpdates.check(String(id), { fresh: true });
    else await agentUpdates.checkAll({ fresh: true });
    return roster.list();
  });
  agentHandle('desktop:agents:update', ({ id }) => agentUpdates.update(String(id)));
  agentHandle('desktop:agents:setup', async ({ id }) => {
    if (id !== 'claude') return { ok: false, error: 'No desktop setup for this agent.' };
    try { await shell.openExternal('claude://'); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  /* the app's part of Editor's diagnostic report (app-report.mjs): the agents as found now, each one's --version */
  const appReport = () => gatherAppReport({ list: () => roster.refresh(), check: checkAgentProgram }, {
    version: app.getVersion(), flavor: FLAVOR, packaged: app.isPackaged, channel: updates?.snapshot()?.channel ?? null,
    electron: process.versions.electron, pathSource: lastPathSource(),
  });
  agentHandle('desktop:agents:report', appReport);
  /* the chat's "Copy diagnostic report" by a turn that failed: what Editor's report has (`bobbyfilm doctor`, with the
     last week's problems) and the app's agents, on the clipboard (the chat's page may not be let write it) */
  agentHandle('desktop:diagnostics:copy', async ({ offline }) => {
    const [computer, own] = offline === true ? ['', ''] : await Promise.all([
      editorApi('/api/doctor', 'GET', undefined, AbortSignal.timeout(3000)).then((r) => String(r.text ?? ''), () => ''),
      appReport().catch(() => ''),
    ]);
    const report = [computer || offlineEditorReport(), own].filter(Boolean).join('\n\n────────\n\n');
    clipboard.writeText(report);
    return { ok: true };
  });
  agentHandle('desktop:agents:shown', ({ id, shown }) => { roster.setShown(String(id), shown === true); return { ok: true }; });
  agentHandle('desktop:agents:bobbyfilm-models', ({ config }) => bobbyfilmAgent.saveModels(config));
  agentHandle('desktop:agents:model-menu', ({ id, config }) => agentCatalogs.saveModels(String(id), config));
  agentHandle('desktop:agents:model-refresh', ({ id, model, fresh }) => {
    if (id === 'bobbyfilm') { void bobbyfilmAgent.refresh({ fresh: fresh === true }); return { ok: true }; }
    agentCatalogs.refresh(String(id), { fresh: fresh === true, model });
    return { ok: true };
  });
  agentHandle('desktop:agents:own-model', ({ config }) => roster.saveOwnModel(config));
  agentHandle('desktop:agents:own-model-remove', ({ id }) => { roster.removeOwnModel(String(id)); return { ok: true }; });
  agentHandle('desktop:agents:own-services', () => roster.localServices());
  agentHandle('desktop:agents:own-models-at', ({ format, baseUrl }) => roster.modelsAt({ format, baseUrl }));
  /* the product's AI memory: the main process owns the file, checks the window and keeps previews one-shot */
  const memory = registerMemoryIpc({
    dataDir: DATA, fromPage, log: timedLog,
    ownerOf: () => memory.store.localOwnerId,
  });
  memory.register((channel, fn) => ipcMain.handle(channel, fn));
  ipcMain.handle('desktop:reveal', (event, path) => { if (fromPage(event) && typeof path === 'string' && path) shell.showItemInFolder(path); });
  /* on the window of the page that asks (an editor's own one: its export's "Save to") */
  ipcMain.handle('desktop:pick-folder', (event, options) => (fromPage(event) ? pickFolder(options, pageOf(event.sender)?.window) : null));
  ipcMain.handle('desktop:pick-files', (event, options) => (fromPage(event) ? pickFiles(options, pageOf(event.sender)?.window) : []));
  /* a picture of part of the window (the viewer, for a reference in the chat): what the person sees at the screen's
     pixels, as JPEG; as PNG with `how.lossless` (a moment kept as a cover's picture, drawn again pixel for pixel: Cut's
     cover design; a JPEG's color is half as fine, and a red line went soft) */
  ipcMain.handle('desktop:capture', async (event, rect, how) => {
    if (!fromPage(event) || !rect || typeof rect !== 'object') return null;
    /* given in the page's px, taken in the window's (page-zoom.mjs) */
    const box = windowRect({ x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) }, event.sender.getZoomFactor());
    if (!Object.values(box).every((n) => Number.isFinite(n)) || box.width < 2 || box.height < 2 || box.width > 8000 || box.height > 8000) return null;
    const image = await event.sender.capturePage(box).catch(() => null);
    if (!image || image.isEmpty()) return null;
    return (how?.lossless === true ? image.toPNG() : image.toJPEG(88)).toString('base64');
  });
  /* a page's window blurred: for another part of the app (its Browser, another of its windows), or for another app,
     which a menu open in the page stays open for (a screenshot tool takes the focus: Editor's lib/focus-left.ts) */
  ipcMain.handle('desktop:app-focused', (event) => fromPage(event) && BaseWindow.getFocusedWindow() !== null);

  ipcMain.handle('desktop:update-restart', (event) => (fromPage(event) ? updates?.restart() : { ok: false }));
  /* Settings → About: the state now, and a check that answers with the state it ends in (no dialog) */
  ipcMain.handle('desktop:update-state', (event) => (fromPage(event) ? updates?.snapshot() ?? null : null));
  ipcMain.handle('desktop:update-check', (event) => (fromPage(event) ? updates?.check() ?? null : null));

  /* the menu bar speaks the page's language (the system's until the page says), built again when it changes */
  function showMenu() {
    const language = appLanguage(state.language, app.getPreferredSystemLanguages());
    if (language === menuLanguage) return;
    menuLanguage = language;
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenuTemplate({
      language,
      productName: PRODUCT_NAME,
      packaged: app.isPackaged,
      toggleChat: () => activeView()?.webContents.send('desktop:toggle-chat'),
      openProject: () => void openProjectFolder(),
      openSettings: () => { focusWindow(); activeView()?.webContents.send('desktop:open-settings'); },
      /* an editor's own window in front: its page */
      reload: () => reloadPage(focusedBench()?.view ?? activeView()),
      devTools: () => (focusedBench()?.view ?? activeView())?.webContents.toggleDevTools(),
      tabs: {
        /* the projects window, in the page in front, to pick the project a new tab shows */
        open: () => activeView()?.webContents.send('desktop:tabs:pick') ?? views.get(HOME)?.webContents.focus(),
        /* an editor's own window in front: it closes, its workbench back among its project's tabs */
        close: () => { const bench = focusedBench(); if (bench) bench.window.close(); else closeTabOrWindow(win, { mac, activeId: tabs?.activeId(), closeTab }); },
        reopen: () => { const tab = tabs?.reopen(); if (tab) showTab(tab.id); },
        step: (by) => {
          const list = tabs?.list() ?? [];
          const i = list.findIndex((t) => t.active);
          if (list.length > 1) showTab(list[(i + by + list.length) % list.length].id);
        },
        pick: (n) => { const list = tabs?.list() ?? []; const tab = n === 9 ? list.at(-1) : list[n - 1]; if (tab) showTab(tab.id); },
      },
      updates: updates.packaged ? {
        check: () => updates.manualCheck(menuLanguage),
        beta: updates.channel() === 'beta',
        setBeta: (on) => updates.setChannel(on ? 'beta' : 'stable'),
      } : null,
    })));
  }
  showTray();
  /* The menu is built after the first visible frame: its template needs the system language and is not needed to
     paint the window, so keeping it off the critical path shortens the time to the first frame. */
  setTimeout(showMenu, 250).unref?.();
  launched('desktop IPC ready');
}

/* a terminal's Ctrl-C, or the launcher passing one on: quit the way the menu does, so Editor writes its history */
process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
app.on('activate', () => focusWindow());
app.on('window-all-closed', () => app.quit());
app.on('child-process-gone', (_event, details) => {
  /* the GPU process gone (a driver's fault, the graphics chip out of memory): Chromium starts another, and every page
     is to draw into it. Said in the log and among the problems (Settings → Developer's report): a Mac user's window
     went black now and then on 0.5.5 and nothing said why (2026-12-10). The pages are checked for a picture once the
     new one has had a moment to start */
  if (!quitting && details.type === 'GPU' && details.reason !== 'clean-exit') {
    const what = `GPU process gone (${details.reason}, ${details.exitCode})`;
    log(`${new Date().toISOString()} ${what}\n`);
    editorProblem('GPU process', what, String(details.exitCode));
    /* A driver that keeps killing the GPU process ends with a black window and "GPU isn't usable. Goodbye.".
       Restart once into software rendering: the app opens on every computer, previews are slower there. The env var
       is carried into the new process, so softwareGpu is true there and this cannot loop. */
    if (shouldRestartOnGpuCrash({ softwareGpu, restarted: gpuRestarted, reason: details.reason })) {
      gpuRestarted = true;
      log(`${new Date().toISOString()} Restarting with software rendering (BOBBYFILM_SOFTWARE_GPU=1)\n`);
      try {
        app.relaunch({ args: process.argv.slice(1), env: softwareGpuEnv(process.env) });
        app.exit(0);
      } catch (error) {
        log(`Could not restart into software rendering: ${error}\n`);
      }
      return;
    }
    setTimeout(() => checkEveryPicture('GPU process gone'), 1000);
    return;
  }
  if (quitting || details.type !== 'Utility' || details.reason === 'clean-exit') return;
  if (details.name !== 'BobbyFilm Editor' && details.serviceName !== 'BobbyFilm Editor') return;
  const { reason, exitCode, systemErrorCode } = details;
  editorProblem('Electron utility process', `Editor process lost (${reason}, ${exitCode}${systemErrorCode == null ? '' : `, system error ${systemErrorCode}`})`, String(exitCode));
});
/* quitting while Editor exports or sends a work to the Community would stop it: asked once, the person's word decides */
let quitAsked = false;
let checkingQuit = false;
app.on('before-quit', (event) => {
  if (!quitting && !quitAsked && editor) {
    event.preventDefault();
    if (checkingQuit) return;
    checkingQuit = true;
    void editorBusy().catch(() => null).then(async (busy) => {
      if (busy !== false) {
        const language = appLanguage(state.language, app.getPreferredSystemLanguages());
        const [busyTitle, busyDetail, quitAnyway, keepWorking, unknownTitle, unknownDetail] = QUIT_BUSY_WORDS[language] ?? QUIT_BUSY_WORDS.en;
        const message = busy === null ? unknownTitle : busyTitle, detail = busy === null ? unknownDetail : busyDetail;
        const options = { type: /** @type {const} */ ('warning'), title: PRODUCT_NAME, message, detail, buttons: [quitAnyway, keepWorking], defaultId: 1, cancelId: 1 };
        const { response } = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
        if (response !== 0) return;
      }
      quitAsked = true;
      app.quit();
    }).catch((error) => {
      editorProblem('Quit confirmation', String(error), 'QUIT_CONFIRMATION');
    }).finally(() => { checkingQuit = false; });
    return;
  }
  quitAfterEditor(event, {
    quitting, markQuitting, editor,
    /* and the ones opened only to ask (signed in? its options?), which belong to no chat */
    closeAgents: () => { agentUpdates?.stop(); agentCatalogs?.close(); localAgents?.closeAll(); closeEverySession?.(); }, quit: () => app.quit(),
  });
});
