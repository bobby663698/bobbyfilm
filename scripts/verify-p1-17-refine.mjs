#!/usr/bin/env node
// @ts-check
/**
 * P1-17 installed-app evidence: four explicit AI-refine scopes, exact counts, preview/confirm/retry/undo,
 * locked-track and confirmed-version protection. Uses the running Editor's real API (4747), never writes
 * into an existing project. Every check is recorded honestly; no simulated results.
 *
 *   BOBBYFILM_CDP_PORT=9222 BOBBYFILM_EVIDENCE_DIR=... node scripts/verify-p1-17-refine.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EDITOR = process.env.BOBBYFILM_EDITOR || 'http://127.0.0.1:4747';
const CDP_PORT = process.env.BOBBYFILM_CDP_PORT || '9222';
const OUT = process.env.BOBBYFILM_EVIDENCE_DIR || 'F:/bobbyfilm-build-tmp/export-evidence/overnight-20261230/round-34';
mkdirSync(OUT, { recursive: true });

const cdpPages = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
const editorUrl = cdpPages.find((p) => String(p?.url ?? '').includes('4747'))?.url;
const key = (editorUrl ? new URL(editorUrl).searchParams.get('key') : null) || process.env.BOBBYFILM_EDITOR_KEY || null;
if (!key) throw new Error(`Editor page/key not found on CDP ${CDP_PORT}`);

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

const items = [];
const record = (id, name, ok, detail) => {
  items.push({ id, name, status: ok ? 'pass' : 'fail', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`);
};

const made = await api('/api/projects', { name: 'P1-17 AI 批量批改隔离核验' });
const project = made.data?.project;
if (!project) throw new Error(`could not create isolated project: ${JSON.stringify(made.data)}`);
const pid = project.id;
const filmFile = join(project.path, 'bobbyfilm.html');
const baseFilm = [
  '<!doctype html><html><body>',
  '  <section>',
  '    <video id="c1" src="assets/a.mp4#t=0,4" at="0" speed="1"></video>',
  '    <video id="c2" src="assets/b.mp4#t=0,4" at="4" speed="1"></video>',
  '    <video id="c3" src="assets/c.mp4#t=0,4" at="8" speed="1"></video>',
  '  </section>',
  '  <section locked>',
  '    <video id="locked1" src="assets/d.mp4#t=0,4" at="0" speed="1"></video>',
  '  </section>',
  '</body></html>',
  '',
].join('\n');
writeFileSync(filmFile, baseFilm, 'utf8');
const prefix = `/api/plugins/film/projects/${encodeURIComponent(pid)}/assist/refine`;

try {
  const scopeRes = await api(`${prefix}/scope`);
  const scopes = scopeRes.data?.scopes ?? [];
  record('P1-17a', '四种批改范围与可执行能力目录',
    scopeRes.status === 200 && ['current-clip', 'single', 'selected', 'batch'].every((s) => scopes.includes(s))
      && Array.isArray(scopeRes.data?.capabilities) && scopeRes.data.capabilities.includes('color.adjust'),
    `scopes=${scopes.join(',')} capabilities=${(scopeRes.data?.capabilities ?? []).length}`);

  const bodyFor = (scope) => ({
    scope,
    ...(scope === 'current-clip' ? { atMs: 5000 } : {}),
    ...(scope === 'single' ? { clipId: 'c2' } : {}),
    ...(scope === 'selected' ? { clipIds: ['c1', 'c2'] } : {}),
    capability: 'color.adjust',
    input: { brightness: 0.1 },
    protectedClipIds: ['c3'],
  });
  const expected = { 'current-clip': 1, single: 1, selected: 2, batch: 2 };
  const protectedClips = ['c3', 'locked1'];
  for (const scope of ['current-clip', 'single', 'selected', 'batch']) {
    const preview = await api(`${prefix}/preview`, bodyFor(scope));
    const p = preview.data;
    const noProtectedOps = (p?.affectedClipIds ?? []).every((id) => !protectedClips.includes(id))
      && (p?.ops ?? []).every((op) => (op?.edits ?? []).every((e) => !protectedClips.includes(String(e?.clip ?? ''))));
    const skippedOk = scope === 'batch'
      ? p?.skipped?.some((s) => s.clipId === 'locked1' && s.reason === 'LOCKED_TRACK')
        && p?.skipped?.some((s) => s.clipId === 'c3' && s.reason === 'CONFIRMED_VERSION')
      : (p?.skipped ?? []).every((s) => !protectedClips.includes(s.clipId));
    const ok = preview.status === 200 && p?.ok === true && p?.verdict?.verdict === 'allow'
      && p?.affected === expected[scope] && p?.ops?.length === expected[scope]
      && noProtectedOps && skippedOk;
    record(`P1-17b-${scope}`, `范围 ${scope} 预览、数量与锁定轨/已确认保护`,
      ok, `affected=${p?.affected} total=${p?.total} ops=${p?.ops?.length} skipped=${JSON.stringify(p?.skipped ?? [])} failed=${(p?.failed ?? []).length}`);
    if (!ok) continue;

    const before = readFileSync(filmFile, 'utf8');
    const mismatch = await api(`${prefix}/confirm`, { plan: p, confirmCount: p.affected + 1 });
    const countOk = mismatch.status === 409 && mismatch.data?.reason === 'COUNT_MISMATCH' && readFileSync(filmFile, 'utf8') === before;
    record(`P1-17c-${scope}`, `范围 ${scope} 数量确认不符拒绝写盘`, countOk, `status=${mismatch.status} reason=${mismatch.data?.reason}`);

    const omitted = await api(`${prefix}/confirm`, { plan: p });
    record(`P1-17c2-${scope}`, `范围 ${scope} 漏填数量拒绝写盘`,
      omitted.status === 409 && omitted.data?.reason === 'COUNT_MISMATCH' && readFileSync(filmFile, 'utf8') === before,
      `status=${omitted.status}`);
    const confirm = await api(`${prefix}/confirm`, { plan: p, confirmCount: p.affected });
    const after = readFileSync(filmFile, 'utf8');
    const applied = confirm.status === 200 && confirm.data?.refine?.affected === expected[scope]
      && after !== before && after.includes('--fx-brightness: 110%')
      && !after.includes('id="locked1" style="--fx-brightness')
      && !after.includes('id="c3" style="--fx-brightness');
    record(`P1-17d-${scope}`, `范围 ${scope} 真实写回且不污染未选/锁定片段`, applied,
      `status=${confirm.status} rev=${String(confirm.data?.rev ?? '').slice(0, 8)} changed=${after !== before}`);

    const old = await api(`${prefix}/undo`, { ...confirm.data?.undo });
    record(`P1-17e0-${scope}`, `范围 ${scope} 漏填 base 拒绝撤销`,
      old.status === 409 && readFileSync(filmFile, 'utf8') === after, `status=${old.status}`);
    const undo = await api(`${prefix}/undo`, { ...confirm.data?.undo, base: confirm.data?.rev });
    record(`P1-17e-${scope}`, `范围 ${scope} 精确撤销快照`, undo.status === 200 && readFileSync(filmFile, 'utf8') === before,
      `status=${undo.status} restored=${readFileSync(filmFile, 'utf8') === before}`);

    const stale = await api(`${prefix}/confirm`, { plan: { ...p, baseRev: 'stale-rev' }, confirmCount: p.affected });
    record(`P1-17f-${scope}`, `范围 ${scope} 过期预览 409 拒绝`, stale.status === 409 && stale.data?.reason === 'STALE_REV',
      `status=${stale.status} reason=${stale.data?.reason}`);
  }

  /* Failed-item retry: an annotation names a preview-only capability, then retry with a real one replans only that item. */
  const failed = await api(`${prefix}/preview`, {
    scope: 'batch',
    annotations: [
      { clipId: 'c1', capability: 'color.previewOnly', input: {} },
      { clipId: 'locked1', capability: 'color.adjust', input: { brightness: 0.1 } },
    ],
  });
  const retried = await api(`${prefix}/retry`, { previous: failed.data, capability: 'color.adjust', input: { brightness: 0.1 } });
  const narrowed = await api(`${prefix}/retry`, { previous: failed.data, clipIds: ['c1', 'c2', 'c3'], capability: 'color.adjust', input: { brightness: 0.1 } });
  record('P1-17g2', '指定名单仍只允许重试失败项', narrowed.status === 200 && narrowed.data?.affected === 1
    && narrowed.data?.affectedClipIds?.[0] === 'c1', `affected=${narrowed.data?.affected}`);
  record('P1-17g', '失败项按批注定向重试',
    failed.status === 200 && (failed.data?.failed ?? []).length === 1 && failed.data?.failed?.[0]?.clipId === 'c1'
      && failed.data?.affected === 0
      && retried.status === 200 && retried.data?.ok === true && retried.data?.affected === 1
      && retried.data?.affectedClipIds?.[0] === 'c1',
    `failed=${(failed.data?.failed ?? []).length} retriedAffected=${retried.data?.affected}`);
} finally {
  /* Isolated project only: never touch the user's projects. */
  try { await api(`/api/projects/${encodeURIComponent(pid)}`, undefined, 'DELETE'); } catch { /* keep if API has no delete */ }
}

const result = {
  at: new Date().toISOString(),
  editor: EDITOR,
  cdp: CDP_PORT,
  summary: { total: items.length, pass: items.filter((x) => x.status === 'pass').length, fail: items.filter((x) => x.status === 'fail').length },
  items,
  ok: items.every((x) => x.status === 'pass'),
};
const file = join(OUT, 'p1-17-refine.json');
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(`\nP1-17 evidence ok=${result.ok} summary=${JSON.stringify(result.summary)} file=${file}`);
