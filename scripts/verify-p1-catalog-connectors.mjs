#!/usr/bin/env node
// @ts-check
/**
 * P1-10 (78-capability catalog) and P1-11 (145 connectors) real installed-app evidence.
 * Every catalog entry is invoked with its own sample input through the installed capability-route;
 * the 12 APPLYABLE capabilities are additionally applied to an isolated project with real media,
 * saved, undone and reopened. Connectors are deduped and cross-checked against the running desktop
 * app's connector states; no third-party service is called without authorization.
 */
import { mkdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const EDITOR = 'http://127.0.0.1:4747';
const CDP = 'http://127.0.0.1:9222';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-02';
await mkdir(OUT, { recursive: true });

const pages = await (await fetch(`${CDP}/json/list`)).json();
const url = pages.find((p) => p.url.includes('4747'))?.url;
if (!url) throw new Error('Installed Editor page not found on CDP 9222');
const key = new URL(url).searchParams.get('key');
if (!key) throw new Error('Editor key missing');
const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`${EDITOR}${path}`, {
    method,
    headers: { 'x-editor-key': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};

const catalog = (await import('../plugins/film/src/lib/capability-catalog.ts')).CAPABILITY_CATALOG;
const { APPLYABLE } = await import('../plugins/film/server/capability-apply.mjs');
const { listConnectors } = await import('../packages/bobbyfilm/src/connector-list.mjs');

const problems = [];
const check = (ok, label, detail) => { if (!ok) problems.push(`${label}: ${detail}`); console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : String(detail).slice(0, 300)); };

/* P1-10: isolated project with one real short clip for apply/undo/reopen evidence. */
const ffmpeg = 'F:/新建文件夹/bobbyfilm/resources/runtime/ffmpeg/ffmpeg.exe';
const { spawnSync } = await import('node:child_process');
const made = await api('/api/projects', { name: 'P1能力目录核验隔离项目' });
const project = made.data.project ?? made.data;
const pid = project.id, root = project.path;
require('node:fs').mkdirSync(`${root}/assets`, { recursive: true });
const ff = spawnSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
  'testsrc2=size=640x360:rate=25:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast',
  '-pix_fmt', 'yuv420p', `${root}/assets/c.mp4`], { encoding: 'utf8', timeout: 120000 });
check(ff.status === 0, 'isolated real media generated', ff.status === 0 ? '' : String(ff.stderr).slice(-200));
const filmApi = `/api/plugins/film/projects/${encodeURIComponent(pid)}`;
await api(`${filmApi}/film`, {});
const initial = await api(`${filmApi}/edit`, { base: null,
  ops: [{ op: 'insert', clip: { id: 'c1', src: 'assets/c.mp4', at: 0, time: [0, 3] }, track: { insert: 0 } }] });
check(initial.status === 200 && typeof initial.data?.rev === 'string', 'isolated film created', JSON.stringify(initial.data).slice(0, 200));

const declared = await api(`${filmApi}/capabilities`);
const names = declared.data?.names ?? [];
check(names.length === catalog.length && catalog.every((m) => names.includes(m.name)),
  'installed capability route matches 78-item catalog 1:1', `${names.length} vs ${catalog.length}`);

const results = [];
for (const m of catalog) {
  const r = await api(`${filmApi}/capability/${encodeURIComponent(m.name)}`, m.sample);
  results.push({ name: m.name, title: m.title, group: m.group, status: r.status, ok: r.status === 200,
    applyable: APPLYABLE.includes(m.name), response: r.status === 200 ? r.data : String(r.data).slice(0, 300) });
}
const failed = results.filter((r) => !r.ok);
check(failed.length === 0, 'all 78 catalog samples execute on installed build', `${results.length - failed.length}/${results.length}` +
  (failed.length ? ` failures=${failed.map((f) => `${f.name}:${f.status}`).join(',')}` : ''));

/* Apply + save + exact undo + reopen for the 12 capabilities that really change the film. */
const clipsInfo = await api(`${filmApi}/capability/clips`);
const realClipId = clipsInfo.data?.clips?.[0]?.id;
check(Boolean(realClipId), 'real clip id discovered for apply inputs', JSON.stringify(clipsInfo.data?.clips ?? []).slice(0, 200));
const applyInput = (name, sample) => {
  const input = structuredClone(sample ?? {});
  if (input && typeof input === 'object') input.clipId = realClipId;
  if (name === 'anim.keyframes') input.keys = input.keys.map((k) => ({ t: k.t, prop: k.prop, v: k.value }));
  if (name === 'color.adjust') return { clipId: realClipId, adjust: { brightness: 0.1 } };
  return input;
};
const baseText = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
const applyResults = [];
for (const name of APPLYABLE) {
  const meta = catalog.find((m) => m.name === name);
  const applied = await api(`${filmApi}/capability/apply`, { name, input: applyInput(name, meta?.sample) });
  const snapshot = applied.data?.undo;
  const undoRes = snapshot?.text && typeof snapshot.rev === 'string'
    ? await api(`${filmApi}/capability/undo`, { text: snapshot.text, rev: snapshot.rev })
    : { status: 400, data: 'missing undo snapshot' };
  let undoneText = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
  for (let k = 0; k < 10 && undoneText !== (snapshot?.text ?? baseText); k++) {
    await new Promise((r) => setTimeout(r, 100));
    undoneText = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
  }
  applyResults.push({ name, status: applied.status, applied: applied.status === 200, changedRev: applied.data?.rev ?? null,
    undoStatus: undoRes.status, exactUndo: undoneText === baseText,
    snapshotMatchesBaseline: snapshot?.text === baseText,
    error: applied.status === 200 ? null : applied.data });
}
check(applyResults.every((r) => r.applied), 'all 12 applyable capabilities produce real saved ops',
  JSON.stringify(applyResults.filter((r) => !r.applied)));
check(applyResults.every((r) => r.undoStatus === 200 && r.exactUndo), 'each capability undo restores exact film text',
  JSON.stringify(applyResults.filter((r) => !r.exactUndo)));
const afterText = await readFile(join(root, 'bobbyfilm.html'), 'utf8');
check(baseText === afterText, 'final film text identical to baseline', `before=${baseText.length} after=${afterText.length}`);
const reopened = await api(`${filmApi}/capability/clips`);
check(reopened.status === 200 && reopened.data?.clips?.length === 1, 'film survives reopen after apply/undo', JSON.stringify(reopened.data).slice(0, 200));

/* P1-10 0.6.0 upstream-diff items: read the tracked diff doc and mark operational verification coverage honestly. */
const diffName = (await import('node:fs')).readdirSync('docs').find((n) => /0\.6\.0-DIFF\.md$/.test(n));
const diffDoc = diffName ? await readFile(join('docs', diffName), 'utf8') : '';
const diffRows = diffDoc.split(/\r?\n/).filter((l) => /^\| (H\d+|A\d+|C\d+) \|/.test(l));
const diffItems = diffRows.map((l) => {
  const c = l.split('|').map((s) => s.trim());
  return { id: c[1], title: c[2], statusInTrackingDoc: c[4], batch: c[6], verificationInDoc: c[7] };
});

/* P1-11: dedupe and cross-check all connectors; no third-party call is made. */
const shipped = listConnectors();
const ids = shipped.map((c) => c.id);
const uniqueIds = new Set(ids);
check(shipped.length === 145 && uniqueIds.size === 145, '145 connectors discovered and deduped', `${shipped.length} total / ${uniqueIds.size} unique`);
const { chromium } = require('F:/新建文件夹/bobbyfilm/resources/cli/node_modules/playwright-core');
const browser = await chromium.connectOverCDP(CDP);
let states = null;
try {
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('4747'));
  states = await page?.evaluate(() => window.bobbyfilmNative?.connectors?.list?.() ?? null);
} finally { await browser.close(); }
check(Array.isArray(states) && states.length === shipped.length, 'running desktop app reports matching connector states',
  `states=${Array.isArray(states) ? states.length : typeof states} shipped=${shipped.length}`);
const byState = {};
for (const s of states ?? []) {
  const keyStatus = String(s.status ?? s.state ?? 'unknown');
  byState[keyStatus] = (byState[keyStatus] ?? 0) + 1;
}
const connectorDoc = await readFile('docs/CONNECTORS-0.6.0-CHECK.md', 'utf8');
const docRows = connectorDoc.split(/\r?\n/).filter((l) => /^\| \d+ \|/.test(l));
check(docRows.length === 145, 'per-connector tracking table has 145 rows', `${docRows.length}`);
const connectorCategories = {
  registeredOnly: shipped.map((c) => c.id),
  simulatedSuccessfulCalls: [],
  verifiedRealCalls: [],
  failedOrMissingAuth: Object.entries(byState).filter(([k]) => /expired|error|failed|missing|unauthorized/i.test(k)).map(([k, v]) => ({ status: k, count: v })),
  stateBreakdown: byState,
  note: '本机未登录第三方账号；目录数量不是可用数量。未发起任何未授权外部调用，真实调用均登记为缺授权未测。',
};

const evidence = {
  at: new Date().toISOString(), projectId: pid, projectPath: root,
  p1_10: {
    catalogCount: catalog.length, routeNames: names.length, sampleExecutions: results.length,
    passed: results.length - failed.length, failed: failed.map((f) => ({ name: f.name, status: f.status, response: f.response })),
    applyable: APPLYABLE.length, applyResults, undoOk: applyResults.every((r) => r.undoStatus === 200),
    exactUndo: applyResults.every((r) => r.exactUndo), reopenOk: reopened.status === 200,
    entryOnlyOrDescriptionOnly: results.filter((r) => !r.applyable).map((r) => r.name),
    notApplicable: ['保存/撤销/重开/导出：78 项中的 66 项为纯决策与判定函数，无工程写入，不适用操作-撤销-导出闭环'],
    upstream060Rows: diffItems,
    upstream060Note: '78 项能力目录与 0.6.0 上游差异接入条目不是同一集合；0.6.0 接入项状态按 docs 中的 0.6.0 差异文档与后续批次证据单列，未在本脚本逐项实操的标为未验。',
  },
  p1_11: { discovered: shipped.length, unique: uniqueIds.size, desktopStates: states?.length ?? null,
    categories: connectorCategories, trackingRows: docRows.length },
  problems, ok: problems.length === 0,
};
const file = `${OUT}/p1-10-11-catalog-connectors.json`;
await writeFile(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
console.log(`P1-10/11 evidence ok=${evidence.ok} file=${file}`);
if (problems.length) process.exitCode = 1;
