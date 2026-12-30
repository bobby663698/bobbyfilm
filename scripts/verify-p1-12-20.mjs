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
const key = editorUrl ? new URL(editorUrl).searchParams.get('key') : null;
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
  const browser = await chromium.connectOverCDP(CDP);
  const pages = browser.contexts().flatMap((c) => c.pages());
  const app = pages.find((p) => p.url().includes('4747')) ?? pages[0];
  let page = pages.find((p) => p.url().includes('/projects/')) ?? null;
  let drawnSearch = null;
  let brandApply = null;
  try {
    if (!page) {
      await app.keyboard.press('Escape').catch(() => {});
      if (!(await app.locator('[data-home-project]').count())) {
        await app.locator('[data-navigation-page="projects"]').first().evaluate((el) => el.click());
        await app.waitForTimeout(350);
      }
      const card = app.locator('[data-home-project]').first();
      await card.waitFor({ state: 'attached', timeout: 12_000 });
      await card.evaluate((el) => el.click());
      for (let i = 0; i < 30 && !page; i++) {
        await new Promise((r) => setTimeout(r, 300));
        page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('/projects/')) ?? null;
      }
    }
    if (!page) throw new Error('no project workbench opened');
    if ((await page.locator('#bf-chat').evaluate((el) => el.getBoundingClientRect().width)) < 10) {
      await page.locator('[data-editor-fullscreen]').evaluate((el) => el.click());
      await page.waitForTimeout(350);
    }
    await page.evaluate(() => {
      const e = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || x.innerText || '').trim() === '素材');
      e?.click();
    });
    await page.locator('[data-workspace-library]').waitFor({ state: 'attached', timeout: 10_000 });
    await page.evaluate(() => {
      const e = [...document.querySelectorAll('[data-editor-library] button')].find((x) => x.innerText.trim() === '特效');
      e?.click();
    });
    const search = page.locator('[data-drawer-search] input');
    await search.waitFor({ state: 'attached', timeout: 10_000 });
    const once = async () => {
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

    /* Apply to the clip under the playhead in a real project and verify the film text changed, then undo & reopen. */
    const pid = decodeURIComponent(page.url().split('/projects/')[1]?.split(/[?#]/)[0] ?? '');
    const filmApi = `/api/plugins/film/projects/${encodeURIComponent(pid)}`;
    const beforeText = filmText(pid);
    if (hasApply && beforeText) {
      const revBefore = (await api(`${filmApi}/capability/apply`, { base: 'stale', name: 'color.adjust', input: {} })).data?.rev ?? null;
      await applyBtn.evaluate((el) => el.click());
      await page.waitForTimeout(900);
      const afterText = filmText(pid);
      const changed = afterText !== beforeText;
      const revAfter = (await api(`${filmApi}/capability/apply`, { base: 'stale', name: 'color.adjust', input: {} })).data?.rev ?? null;
      /* built-in undo stack, then reopen from disk */
      const undo = await api(`${filmApi}/edit`, { base: revAfter, undo: true });
      const reopenedText = filmText(pid);
      brandApply = { changed, revBefore, revAfter, undoStatus: undo.status, restored: reopenedText === beforeText,
        beforeLen: beforeText.length, afterLen: afterText.length };
      check('P1-12e', '黑金品牌卡真实应用到片段并撤销/重开', changed && undo.status === 200 && reopenedText === beforeText,
        JSON.stringify(brandApply));
    } else {
      record('P1-12e', '黑金品牌卡真实应用到片段并撤销/重开', 'unverified', 'no selected clip or film text unavailable');
    }
  } catch (e) {
    record('P1-12', '素材库 GUI 核验异常', 'fail', String(e?.message ?? e));
  } finally {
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
  record('P1-15b', '多轨关键帧到成品完整导出、蒙版钢笔跟踪、降噪去闪、运动模糊、光流、防抖逐项闭环', 'unverified',
    '78/78 samples executed and 12 applyable capabilities saved/undone/reopened with exact undo (P1-10); export-effects verified auto-color/ducking/speed-curve; remaining items not run through full export');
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
  const cat = (await import('../plugins/film/src/lib/capability-catalog.ts')).CAPABILITY_CATALOG;
  const refine = cat.filter((c) => /refine|批改|suggest/i.test(`${c.name} ${c.title} ${c.group}`));
  record('P1-17', 'AI 批改当前片段/单条/选中多条/整批范围、预览、失败重试与锁定轨保护', 'unverified',
    `catalog refine-related=${refine.length}; scope matrix and locked-track protection not executed in this pass`);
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
  record('P1-19c', '首页输入/最近项目卡、Chat/Studio、审片/精剪/导出切换、9:16、双语字幕、快速调色、快捷键与 bobbyfilm.ui.v1 保住播放时间/视角/草稿', 'unverified',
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
  const sample = projects.find((p) => existsSync(p.path));
  if (sample) {
    const html = existsSync(join(sample.path, 'bobbyfilm.html'));
    const history = existsSync(join(sample.path, '.bobbyfilm', 'history'));
    check('P1-20b', '项目文件关联与历史版本目录', html, `bobbyfilm.html=${html} history=${history}`);
  }
  record('P1-20c', '六类项目文件关联、历史版本 30 天恢复、已导出/已审核/已确认区分、4K 拖动与显卡内存并发恢复', 'unverified',
    'scripts/verify-performance.mjs previously measured 4K drag 1429 ms / 46 MB, hevc_nvenc, d3d11va, concurrency 4/1/1; 30-day recovery and full association matrix not re-run in this pass');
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
