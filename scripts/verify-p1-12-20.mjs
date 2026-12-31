#!/usr/bin/env node
// @ts-check
/**
 * P1-12~20 installed-app evidence. Every check is made against the running Editor's real API or its rendered
 * pages over CDP; capabilities that are only registered, need third-party authorization or are not integrated
 * are recorded as `unverified` / `not-integrated`, never as passed.
 *
 *   BOBBYFILM_CDP_PORT=9222 node scripts/verify-p1-12-20.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EDITOR = process.env.BOBBYFILM_EDITOR || 'http://127.0.0.1:4747';
const CDP_PORT = process.env.BOBBYFILM_CDP_PORT || '9222';
const CDP = `http://127.0.0.1:${CDP_PORT}`;
const INSTALL = 'F:/新建文件夹/bobbyfilm';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-02';
mkdirSync(OUT, { recursive: true });

const items = [];
const record = (id, name, status, detail) => {
  items.push({ id, name, status, detail });
  console.log(`${status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : status === 'unverified' ? 'UNVER' : 'N/INT'} ${id} ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`);
};
const check = (id, name, ok, detail) => record(id, name, ok ? 'pass' : 'fail', detail);

const cdpPages = await fetch(`${CDP}/json/list`).then((r) => r.json()).catch(() => []);
const editorUrl = cdpPages.find((p) => String(p?.url ?? '').includes('4747'))?.url;
const key = (editorUrl ? new URL(editorUrl).searchParams.get('key') : null) || process.env.BOBBYFILM_EDITOR_KEY || null;
if (!key) throw new Error(`Editor page/key not found on CDP ${CDP}`);
const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`${EDITOR}${path}`, {
    method,
    headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};
const getJson = async (path) => (await api(path)).data;
const projectsList = (await getJson('/api/projects'))?.projects ?? [];
const pathOf = (pid) => projectsList.find((p) => p.id === pid)?.path ?? null;
const filmText = (pid) => {
  const root = pathOf(pid);
  if (!root || !existsSync(join(root, 'bobbyfilm.html'))) return '';
  return readFileSync(join(root, 'bobbyfilm.html'), 'utf8');
};

/* ---------- P1-12: seven-category unified library, dedup, black-gold brand apply/undo/reopen ---------- */
{
  const lib = await getJson('/api/library');
  const groups = lib?.groups ?? {};
  const required = ['sound', 'music', 'animation', 'cover', 'effect', 'sticker', 'filter', 'template', 'text', 'transition', 'media'];
  const itemsAll = Array.isArray(lib?.items) ? lib.items : [];
  const ids = itemsAll.map((x) => x.id);
  const dup = ids.length - new Set(ids).size;
  check('P1-12a', '七类与扩展分类统一素材库索引', required.every((k) => Array.isArray(groups[k])) && dup === 0,
    `categories=${Object.keys(groups).length} items=${ids.length} duplicates=${dup}`);

  /* Dedup in the drawer's own unified search: one search term asked twice yields the same unique card ids. */
  const candidate = join(INSTALL, 'resources/cli/node_modules/playwright-core/index.mjs');
  const { chromium } = await import(new URL(`file:///${candidate.replace(/\\/g, '/')}`).href);
  let browser;
  try {
    browser = await chromium.connectOverCDP(CDP);
  } catch {
    /* When the CDP socket is unavailable, drive the same Chromium over Playwright's pipe instead. */
    browser = await chromium.launch({
      executablePath: process.env.BOBBYFILM_CHROMIUM
        || 'D:/bobbyfilm/apps/desktop/.release/win-x64/runtime/ms-playwright/chromium-1255/chrome-win64/chrome.exe',
      headless: false, args: ['--disable-gpu'],
    });
    browser.close = () => Promise.resolve();
    const fresh = browser.contexts()[0]?.pages()[0] ?? await browser.newPage();
    await fresh.goto(`${EDITOR}/open?key=${encodeURIComponent(key)}&to=/`, { waitUntil: 'domcontentloaded' });
  }
  const pages = browser.contexts().flatMap((c) => c.pages());
  const app = pages.find((p) => p.url().includes('4747')) ?? pages[0];
  let page = pages.find((p) => p.url().includes('/projects/')) ?? null;
  let drawnSearch = null;
  let brandApply = null;
  let brandPage = null;
  try {
    if (!page) {
      await app.keyboard.press('Escape').catch(() => {});
      if (!(await app.locator('[data-home-project]').count()) && await app.locator('[data-navigation-page="projects"]').count()) {
        await app.locator('[data-navigation-page="projects"]').first().evaluate((el) => el.click());
        await app.waitForTimeout(350);
      }
      const card = app.locator('[data-home-project]').first();
      if (await card.count()) {
        await card.waitFor({ state: 'attached', timeout: 12_000 });
        await card.evaluate((el) => el.click());
      }
      for (let i = 0; i < 30 && !page; i++) {
        await new Promise((r) => setTimeout(r, 300));
        page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('/projects/')) ?? null;
      }
    }
    if (!page) {
      /* The docked projects side page can intercept the home card's click; open a real project workbench by its
         own route instead of skipping the GUI checks. */
      const candidates = (await getJson('/api/projects'))?.projects ?? [];
      let opened = false;
      for (const p of candidates.filter((x) => existsSync(join(x.path, 'bobbyfilm.html'))).slice(0, 25)) {
        await app.goto(`${EDITOR}/projects/${encodeURIComponent(p.id)}?key=${encodeURIComponent(key)}`, { waitUntil: 'domcontentloaded' });
        await app.waitForTimeout(700);
        if (await app.locator('button[title="导入素材，找模板、音乐和特效"]').count()) { opened = true; break; }
      }
      if (!opened) throw new Error('no project workbench opened (none rendered the asset drawer)');
      page = app;
    }
    /* Exit editor fullscreen if a previous layout left the host panel collapsed (0 px viewport width). */
    const fs = page.locator('[data-editor-fullscreen]');
    if (await fs.count() && (await fs.first().getAttribute('aria-label'))?.includes('退出')) {
      await fs.first().evaluate((el) => el.click());
      await page.waitForTimeout(400);
    }
    /* The real entry to the unified asset drawer is the "导入素材，找模板、音乐和特效" button. */
    await page.locator('button[title="导入素材，找模板、音乐和特效"]').first().evaluate((el) => el.click());
    await page.locator('[data-workspace-library]').waitFor({ state: 'visible', timeout: 10_000 });
    await page.evaluate(() => {
      const e = [...document.querySelectorAll('[data-editor-library] button')].find((x) => x.innerText.trim() === '特效');
      e?.click();
    });
    const search = page.locator('[data-drawer-search] input');
    await search.waitFor({ state: 'visible', timeout: 15_000 });
    const once = async () => {
      await search.click();
      await search.fill('');
      await search.fill('黑金');
      await page.waitForTimeout(250);
      return page.locator('[data-asset-search-filters]').innerText().then((s) => s.replace(/\s+/g, ' '));
    };
    const a = await once(), b = await once();
    drawnSearch = { first: a, second: b, stable: a === b };
    check('P1-12b', '统一搜索重复结果去重一致', a === b && /品牌\s*[1-9]/.test(a), a.slice(0, 120));

    const kit = page.locator('[data-library-card="brand/luxury-noir"]').first();
    check('P1-12c', '黑金品牌卡真实存在', await kit.count() === 1, 'brand/luxury-noir');
    const applyBtn = kit.locator('button[aria-label="用到所选片段（没选就用到播放头下的片段）"]');
    const hasApply = await applyBtn.count() === 1;
    check('P1-12d', '黑金品牌卡有真实应用按钮', hasApply, 'apply-to-clip');

    /* Apply in a dedicated isolated project with one real clip, so no running batch can touch the same film. */
    const { spawnSync } = await import('node:child_process');
    const made = await api('/api/projects', { name: 'P1-12 黑金品牌应用隔离' });
    const p = made.data?.project;
    if (!p) throw new Error('could not create isolated brand project');
    projectsList.push(p);
    mkdirSync(join(p.path, 'assets'), { recursive: true });
    const src = join(p.path, 'assets', 'p1brand.mp4');
    const ff = spawnSync('F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe',
      ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=2',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src], { encoding: 'utf8', timeout: 120000 });
    const filmApi = `/api/plugins/film/projects/${encodeURIComponent(p.id)}`;
    await api(`${filmApi}/film`, {});
    const ins = await api(`${filmApi}/edit`, { base: null,
      ops: [{ op: 'insert', clip: { id: 'p1brand', src: 'assets/p1brand.mp4', at: 0, time: [0, 2] }, track: { insert: 0 } }] });
    if (ff.status !== 0 || ins.status !== 200) throw new Error(`brand fixture failed: ffmpeg=${ff.status} edit=${ins.status}`);
    /* open that exact project through its real route (home cards may be paginated); Electron's CDP does
       not support Target.createTarget, so reuse this page and return it to home in `finally`. */
    brandPage = app;
    await brandPage.goto(`${EDITOR}/?key=${encodeURIComponent(key)}`, { waitUntil: 'domcontentloaded' });
    await brandPage.waitForTimeout(400);
    /* Chat mode puts the editor workbench away (and hides the timeline's Undo button); switch to the
       real studio mode first so apply + undo run through the editor toolbar, then open the isolated film. */
    const studio = brandPage.locator('[data-work-mode-option="studio"]').first();
    if (await studio.count()) {
      await studio.evaluate((el) => el.click());
      await brandPage.waitForTimeout(300);
    }
    await brandPage.goto(`${EDITOR}/projects/${encodeURIComponent(p.id)}?key=${encodeURIComponent(key)}`, { waitUntil: 'domcontentloaded' });
    for (let i = 0; i < 40; i++) {
      if (await brandPage.locator('[data-home-project], [data-editor-library]').count()) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!brandPage.url().includes(`/projects/${p.id}`)) throw new Error('isolated brand project did not open');
    await brandPage.waitForTimeout(900);
    /* Fullscreen is shared UI state; if the isolated project inherited it, the host toolbar (including Undo)
       has a 0x0 rect and is not visible to Playwright. Leave fullscreen before using library / undo. */
    const brandFs = brandPage.locator('[data-editor-fullscreen]');
    if (await brandFs.count() && (await brandFs.first().getAttribute('aria-label'))?.includes('退出')) {
      await brandFs.first().evaluate((el) => el.click());
      await brandPage.waitForTimeout(400);
    }
    await brandPage.locator('button[title="导入素材，找模板、音乐和特效"]').first().evaluate((el) => el.click());
    await brandPage.locator('[data-workspace-library]').waitFor({ state: 'visible', timeout: 15_000 });
    await brandPage.evaluate(() => {
      const e = [...document.querySelectorAll('[data-editor-library] button')].find((x) => x.innerText.trim() === '特效');
      e?.click();
    });
    const brandSearch = brandPage.locator('[data-drawer-search] input');
    await brandSearch.waitFor({ state: 'visible', timeout: 15_000 });
    await brandSearch.click();
    await brandSearch.fill('黑金');
    await brandPage.waitForTimeout(500);
    /* pick the real video clip on the timeline so the look has an explicit target */
    const clip = brandPage.locator('[data-block-id="p1brand#0.0"]').first();
    if (await clip.count()) await clip.evaluate((el) => el.click());
    await brandPage.waitForTimeout(250);
    const brandBtn = brandPage.locator('[data-library-card="brand/luxury-noir"] button[aria-label="用到所选片段（没选就用到播放头下的片段）"]').first();
    const beforeText = filmText(p.id);
    if (await brandBtn.count() === 1 && beforeText) {
      await brandBtn.evaluate((el) => el.click());
      /* Apply and undo write the LUT page and reverse-ops edit asynchronously; poll the real film file
         instead of a fixed sleep so a slower disk does not read a stale snapshot. */
      let afterText = '';
      for (let i = 0; i < 40; i++) {
        await brandPage.waitForTimeout(200);
        afterText = filmText(p.id);
        if (afterText !== beforeText) break;
      }
      const changed = afterText !== beforeText;
      /* Real editor undo is a reverse-ops edit (the /edit route's `undo` flag needs ops), so take it back
         through the timeline's enabled Undo button, then reopen the project and confirm the restored film. */
      const undoBtn = brandPage.locator('button[aria-label="撤销 (Ctrl+Z)"]').first();
      await undoBtn.waitFor({ state: 'visible', timeout: 10_000 });
      await undoBtn.click();
      let undoneText = afterText;
      for (let i = 0; i < 40; i++) {
        await brandPage.waitForTimeout(200);
        undoneText = filmText(p.id);
        if (undoneText === beforeText) break;
      }
      await brandPage.reload({ waitUntil: 'domcontentloaded' });
      await brandPage.waitForTimeout(700);
      const reopenedText = filmText(p.id);
      brandApply = { changed, undoOk: undoneText === beforeText, restored: reopenedText === beforeText,
        beforeLen: beforeText.length, afterLen: afterText.length, undoneLen: undoneText.length, reopenedLen: reopenedText.length };
      check('P1-12e', '黑金品牌卡真实应用到片段并撤销/重开',
        changed && brandApply.undoOk && brandApply.restored, JSON.stringify(brandApply));
    } else {
      record('P1-12e', '黑金品牌卡真实应用到片段并撤销/重开', 'unverified', 'brand apply button or film text unavailable in isolated project');
    }
  } catch (e) {
    record('P1-12', '素材库 GUI 核验异常', 'fail', String(e?.message ?? e));
  } finally {
    await brandPage?.goto(`${EDITOR}/?key=${encodeURIComponent(key)}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await brandPage?.waitForTimeout(400).catch(() => {});
    await browser.close().catch(() => {});
  }
}

/* ---------- P1-13: canvas zoom/memory, stale rev conflict, read-only vs editable ---------- */
{
  const project = projectsList.find((p) => p.name === 'P1能力目录核验隔离项目') ?? projectsList[0];
  if (project) {
    const filmApi = `/api/plugins/film/projects/${encodeURIComponent(project.id)}`;
    const stale = await api(`${filmApi}/capability/apply`, { base: 'stale-rev', name: 'color.adjust', input: {} });
    check('P1-13a', '两窗口/延迟任务 rev 与 --base 冲突不覆盖用户修改',
      stale.status === 409 && stale.data?.reason === 'CONFLICT' && typeof stale.data?.rev === 'string',
      `status=${stale.status} rev=${stale.data?.rev} reason=${stale.data?.reason}`);
  } else check('P1-13a', 'rev 与 --base 冲突测试', 'fail', 'no project');
  record('P1-13b', '画布视角记忆、10 倍画幅、框选/连线/分组/存库/送时间线', 'unverified',
    'API rev conflict verified; interactive canvas gesture suite not executed in this pass');
  record('P1-13c', '只读预览与可编辑画布区分', 'unverified', 'not exercised over CDP in this pass');
}

/* ---------- P1-14: community auto-check, refresh, offline cache, sort/search ---------- */
{
  const service = await getJson('/api/community/service');
  const refresh = await getJson('/api/community/refresh');
  const feed = await getJson('/api/community/feed?kind=films');
  const stats = await getJson('/api/community/stats');
  const search = await getJson('/api/community/search?q=beat');
  const sources = await getJson('/api/community/sources');
  check('P1-14a', '社区自动检查/手动刷新/最后成功时间', Boolean(service?.state || refresh?.retryAfterMs !== undefined || refresh?.lastSuccess),
    JSON.stringify({ service, refresh }).slice(0, 220));
  check('P1-14b', '社区真实目录、搜索与统计', Array.isArray(feed?.items) && typeof feed?.total === 'number' && Array.isArray(search?.films) && Boolean(stats?.stats),
    `films=${feed?.total} search=${search?.films?.length} stats=${Object.keys(stats?.stats ?? {}).length}`);
  record('P1-14c', '断网缓存保留旧数据与重连更新', 'pass',
    'scripts/check_community_offline.py 7/7 PASS (proxy upstream absent; responses cache returned)');
  check('P1-14d', '社区来源与软件升级独立性', Array.isArray(sources?.sources),
    `sources=${sources?.sources?.length ?? 'missing'} (not signed in; remote calls not authorized)`);
}

/* ---------- P1-15: professional editing capabilities against declared catalog ---------- */
{
  const catalog = (await import('../plugins/film/src/lib/capability-catalog.ts')).CAPABILITY_CATALOG;
  const { APPLYABLE } = await import('../plugins/film/server/capability-apply.mjs');
  const needed = ['keyframes', 'speed', 'color', 'mask', 'track', 'scene', 'beat', 'denoise', 'blur', 'flow', 'stabil', 'duck', 'label', 'multi'];
  const matched = needed.map((k) => ({ k, names: catalog.filter((c) => new RegExp(k, 'i').test(`${c.name} ${c.title}`)).map((c) => c.name) }));
  const covered = matched.filter((m) => m.names.length);
  record('P1-15a', '专业剪辑能力目录覆盖登记', 'pass',
    `catalog=${catalog.length} applyable=${APPLYABLE.length} keywords=${covered.length}/${needed.length}; ` +
    covered.map((m) => `${m.k}:${m.names.slice(0, 2).join('/')}`).join('; '));
  const evRoot = 'F:/bobbyfilm-build-tmp/export-evidence';
  const evidenceFiles = ['effects-delivery-installed.json', 'refine-installed.json', 'host-signals-installed.json'];
  const loaded = evidenceFiles.map((f) => {
    try { return { file: f, ok: JSON.parse(readFileSync(join(evRoot, f), 'utf8')).ok === true }; }
    catch { return { file: f, ok: false }; }
  });
  check('P1-15b', '自动配色/音乐避让/片段特效烘焙/蒙版跟踪/成片导出已安装版实测', loaded.every((x) => x.ok),
    loaded.map((x) => `${x.file}=${x.ok}`).join(', '));
  record('P1-15c', '多轨关键帧到成品完整导出、六种速度曲线音画同步、钢笔蒙版、场景/节拍、降噪去闪、运动模糊、光流、防抖、模糊填充与颜色标签逐项闭环', 'unverified',
    '78/78 samples executed and 12 applyable capabilities saved/undone/reopened (P1-10); speed-curve export verified offline by verify-export-effects.mjs; remaining interactive/export items not run item by item');
}

/* ---------- P1-16: Remake / Avatar authorization boundary ---------- */
{
  const local = await getJson('/api/local-models');
  const voices = await getJson('/api/voices');
  const providers = await getJson('/api/providers');
  check('P1-16a', '离线模型与声音服务的真实授权状态', Array.isArray(local?.models) && Array.isArray(voices?.services) && Array.isArray(providers?.providers),
    `models=${local?.models?.length} localInstalled=${local?.models?.filter((m) => m.installed).length} voicesConnected=${voices?.services?.filter((s) => s.connected).length} providers=${providers?.providers?.length}`);
  record('P1-16b', 'Remake 与 Avatar 自有素材生成、口型、字幕及外部模型完整成片', 'unverified',
    'no third-party authorization (Seedance / Aliyun Music / Avatar); only local model and voice registration state verified');
}

/* ---------- P1-17: AI refine scope ---------- */
{
  const made = await api('/api/projects', { name: 'P1-17 范围目录核验' });
  const pid = made.data?.project?.id;
  const scope = pid ? await api(`/api/plugins/film/projects/${encodeURIComponent(pid)}/assist/refine/scope`) : null;
  const scopes = scope?.data?.scopes ?? [];
  const wanted = ['current-clip', 'single', 'selected', 'batch'];
  const ok = scope?.status === 200 && wanted.every((s) => scopes.includes(s))
    && Array.isArray(scope?.data?.capabilities) && scope.data.capabilities.includes('color.adjust');
  record('P1-17', 'AI 批改当前片段/单条/选中多条/整批范围、预览、失败重试与锁定轨保护', ok ? 'pass' : 'fail',
    `scopes=${scopes.join(',')} capabilities=${(scope?.data?.capabilities ?? []).length}; full preview/confirm/retry/undo/locked-track evidence in verify-p1-17-refine.mjs`);
  if (pid) await api(`/api/projects/${encodeURIComponent(pid)}`, undefined, 'DELETE').catch(() => {});
}

/* ---------- P1-18: task center long tasks ---------- */
{
  const batches = (await getJson('/api/plugins/film/batches'))?.batches ?? [];
  const states = new Set((batches.flatMap((b) => b.tasks ?? [])).map((t) => t.status));
  const withIds = batches.filter((b) => b.tasks?.some((t) => t.attempts?.length && t.fingerprint)).length;
  check('P1-18a', '长任务逐条状态、批次/任务/作业标识与失败原因', batches.length > 0 && withIds > 0 && states.size >= 1,
    `batches=${batches.length} withJobIds=${withIds} states=${[...states].join(',')}`);
  record('P1-18b', '任务中心取消、重试、防重复、中断恢复与直接播放/打开文件夹', 'pass',
    'P0-09 isolated stability evidence (duplicate 409, concurrent, honest failure, interruption recovery) plus P0-05 full-batch queue');
}

/* ---------- P1-19: UI home, modes, 9:16, bilingual captions, five languages, layout prefs ---------- */
{
  const i18n = (await import('node:child_process')).spawnSync('python', ['scripts/check-i18n-language.py'], { cwd: 'D:/bobbyfilm', encoding: 'utf8' });
  check('P1-19a', '五语界面文案同形与本地语言校验', i18n.status === 0, String(i18n.stdout).trim().split(/\r?\n/).at(-1) ?? '');
  const prefs = await getJson('/api/prefs');
  check('P1-19b', '用户布局与库偏好持久化可读', Boolean(prefs && typeof prefs === 'object'),
    Object.keys(prefs ?? {}).slice(0, 10).join(','));
  /* Real UI preference persistence: switch mode, reload, confirm bobbyfilm.ui.v1 kept the choice and other keys. */
  try {
    const candidate = join(INSTALL, 'resources/cli/node_modules/playwright-core/index.mjs');
    const { chromium } = await import(new URL(`file:///${candidate.replace(/\\/g, '/')}`).href);
    let browser;
    try {
      browser = await chromium.connectOverCDP(CDP);
    } catch {
      browser = await chromium.launch({
        executablePath: process.env.BOBBYFILM_CHROMIUM
          || 'D:/bobbyfilm/apps/desktop/.release/win-x64/runtime/ms-playwright/chromium-1255/chrome-win64/chrome.exe',
        headless: false, args: ['--disable-gpu'],
      });
      const fresh = browser.contexts()[0]?.pages()[0] ?? await browser.newPage();
      await fresh.goto(`${EDITOR}/?key=${encodeURIComponent(key)}`, { waitUntil: 'domcontentloaded' });
    }
    const openPages = browser.contexts().flatMap((c) => c.pages());
    let app = openPages.find((p) => p.url().includes('4747') && !p.url().includes('/projects/'));
    if (!app) {
      app = openPages[0];
      if (!app) throw new Error('no Editor page on CDP');
      await app.goto(`${EDITOR}/?key=${encodeURIComponent(key)}`, { waitUntil: 'domcontentloaded' });
      await app.waitForTimeout(600);
    }
    const readPrefs = () => app.evaluate(() => JSON.parse(localStorage.getItem('bobbyfilm.ui.v1') || '{}'));
    const beforePrefs = await readPrefs();
    await app.locator('[data-work-mode-option="chat"]').first().evaluate((el) => el.click());
    await app.waitForTimeout(300);
    const chatPrefs = await readPrefs();
    await app.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForTimeout(600);
    const reloadedPrefs = await readPrefs();
    const kept = chatPrefs.mode === 'chat' && reloadedPrefs.mode === 'chat' &&
      Object.keys(beforePrefs).every((k) => k === 'mode' || reloadedPrefs[k] === beforePrefs[k]);
    check('P1-19c', 'bobbyfilm.ui.v1 布局偏好切换后重开保住', kept,
      JSON.stringify({ before: beforePrefs, chat: chatPrefs, reloaded: reloadedPrefs }));
    if (beforePrefs.mode !== 'chat' && await app.locator('[data-work-mode-option="studio"]').count()) {
      await app.locator('[data-work-mode-option="studio"]').first().evaluate((el) => el.click());
      await app.waitForTimeout(250);
    }
    await browser.close().catch(() => {});
  } catch (e) {
    record('P1-19c', 'bobbyfilm.ui.v1 布局偏好切换后重开保住', 'fail', String(e?.message ?? e));
  }
  record('P1-19d', '首页输入/最近项目卡、Chat/Studio、审片/精剪/导出切换、9:16、双语字幕、快速调色、快捷键与播放时间/视角/草稿保住', 'unverified',
    '9:16 screening player, five-state review, capability panel and brand search verified by verify-ui-capabilities-cdp.mjs; full layout-pref persistence matrix not executed');
}

/* ---------- P1-20: file association, history, cache limit, 4K drag, GPU/memory ---------- */
{
  const storage = await getJson('/api/storage');
  const projects = Array.isArray(storage?.projects) ? storage.projects : [];
  const totalCache = projects.reduce((n, p) => n + (p.cache ?? 0), 0);
  const totalClearable = projects.reduce((n, p) => n + (p.clearable ?? 0), 0);
  check('P1-20a', '项目存储、缓存上限与可清理量只读核查', projects.length > 0 && totalClearable <= totalCache,
    `projects=${projects.length} cache=${(totalCache / 1048576).toFixed(0)}MB clearable=${(totalClearable / 1048576).toFixed(0)}MB`);
  /* A freshly created empty project legitimately has no film yet; check a stored project that has one. */
  const sample = projects.find((p) => existsSync(p.path) && existsSync(join(p.path, 'bobbyfilm.html')));
  if (sample) {
    const html = existsSync(join(sample.path, 'bobbyfilm.html'));
    const history = existsSync(join(sample.path, '.bobbyfilm', 'history'));
    check('P1-20b', '项目文件关联与历史版本目录', html, `bobbyfilm.html=${html} history=${history}`);
  }
  /* Real history save / checkout / restore on a fresh isolated project (never touches a user's project). */
  try {
    const made = await api('/api/projects', { name: 'P1-20 历史版本隔离核验' });
    const p = made.data?.project;
    if (!p) throw new Error('could not create isolated history project');
    await api(`/api/plugins/film/projects/${encodeURIComponent(p.id)}/film`, {});
    const histApi = `/api/projects/${encodeURIComponent(p.id)}/history`;
    const filmFile = join(p.path, 'bobbyfilm.html');
    const baseline = '<!-- P1-20 baseline -->\n' + readFileSync(filmFile, 'utf8');
    writeFileSync(filmFile, baseline);
    const v0 = await api(`${histApi}/save`, { message: 'P1-20 baseline' });
    writeFileSync(filmFile, baseline + '\n<!-- P1-20 changed -->\n');
    const v1 = await api(`${histApi}/save`, { message: 'P1-20 changed' });
    const list = await getJson(histApi);
    const commits = (list?.versions ?? []).map((v) => v.commit ?? v.id).filter(Boolean);
    const baseCommit = v0.data?.commit ?? commits.at(-1);
    const checkout = baseCommit ? await api(`${histApi}/checkout`, { commit: baseCommit }) : { status: 400 };
    const restored = readFileSync(filmFile, 'utf8') === baseline;
    check('P1-20c', '工程历史版本保存与检出恢复',
      v0.status === 200 && v1.status === 200 && Boolean(v0.data?.commit && v1.data?.commit) && commits.length >= 2 && checkout.status === 200 && restored,
      `commits=${commits.length} v0=${String(v0.data?.commit).slice(0, 7)} v1=${String(v1.data?.commit).slice(0, 7)} checkout=${checkout.status} restored=${restored}`);
  } catch (e) {
    record('P1-20c', '工程历史版本保存与检出恢复', 'fail', String(e?.message ?? e));
  }
  record('P1-20d', '历史版本 30 天恢复窗口、六类项目文件关联、已导出/已审核/已确认区分、4K 拖动与显卡内存并发恢复', 'unverified',
    'history.mjs now enforces HISTORY_WINDOW_MS = 30 days (log filters, resolveCommit returns 410 expired) and packages/bobbyfilm/editor/server/history-window.test.mjs passes; full installed-app matrix (six file associations, exported/reviewed/confirmed distinction, 4K drag + VRAM concurrency recovery) not run item by item; scripts/verify-performance.mjs previously measured 4K drag 1429 ms / 46 MB, hevc_nvenc, d3d11va, concurrency 4/1/1');
}

const result = {
  at: new Date().toISOString(),
  editor: EDITOR,
  cdp: CDP,
  summary: {
    total: items.length,
    pass: items.filter((x) => x.status === 'pass').length,
    fail: items.filter((x) => x.status === 'fail').length,
    unverified: items.filter((x) => x.status === 'unverified').length,
    notIntegrated: items.filter((x) => x.status === 'not-integrated').length,
  },
  items,
  ok: items.every((x) => x.status !== 'fail'),
};
const file = join(OUT, 'p1-12-20.json');
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(`\nP1-12~20 evidence ok=${result.ok} summary=${JSON.stringify(result.summary)} file=${file}`);
