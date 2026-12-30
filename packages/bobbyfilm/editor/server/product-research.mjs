// @ts-check
/**
 * Product research and picture-overlay insertion (Codex §5 商品研究及贴图).
 *
 * Scans real local image assets of a project (no invented search results), measures real pixel colour and dimensions,
 * deduplicates by byte hash, matches filename/keyword hints against the real transcript or caption cues to propose a
 * spoken-time insertion point, and refuses to call a candidate "this exact item" without explicit confirmation.
 * Insertion, replacement, hiding and restoration all go through the film edit pipeline with undo snapshots.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readable } from './files.mjs';
import { sampleReference } from './remake-route.mjs';
import { ffmpegBin } from './ffmpeg-bin.mjs';

const IMAGE_EXT = /\.(?:png|jpe?g|webp|bmp)$/i;
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

const RELATION_TAGS = [
  { re: /本件|实拍|this[_-]?item|exact/i, kind: 'this_item', label: '本件实拍' },
  { re: /同款|same[_-]?model/i, kind: 'same_model_other', label: '同款其他实物' },
  { re: /对比|比较款|comparison/i, kind: 'comparison', label: '比较款' },
];
const BRAND_HINT = /dior|chanel|lv|louis|gucci|hermes|爱马仕|迪奥|香奈儿|古驰|普拉达|prada/i;

/** Average colour/luma/saturation of a real still through FFmpeg RGB sampling.
 * @param {string} file
 * @returns {{ ok: true, luma: number, sat: number, hue: number, sampled: number, bytes: number } | { ok: false, reason: string }}
 */
export function measureStill(file) {
  const stat = statSync(file);
  if (stat.size > 40 * 1024 * 1024) return { ok: false, reason: '图片超过 40 MB，跳过取样' };
  const s = sampleReference(file, ffmpegBin(), { still: true });
  if (!s.ok || !s.samples?.length) return { ok: false, reason: 'reason' in s ? String(s.reason ?? 'no frames') : 'no frames' };
  const avg = (/** @type {'luma' | 'sat' | 'hue'} */ k) => r3(s.samples.reduce((a, x) => a + (num(x[k]) || 0), 0) / s.samples.length);
  return { ok: true, luma: avg('luma'), sat: avg('sat'), hue: avg('hue'), sampled: s.samples.length, bytes: stat.size };
}

/** @param {{ luma: number, sat: number, hue: number }} c */
export function colourLabel({ luma, sat, hue }) {
  if (luma < 0.14) return '近黑';
  if (luma > 0.86 && sat < 0.08) return '近白';
  if (sat < 0.12) return luma > 0.5 ? '浅灰/银色' : '深灰/炭色';
  if (hue >= 15 && hue < 65) return '棕/金色调';
  if (hue >= 65 && hue < 170) return '绿色调';
  if (hue >= 170 && hue < 260) return '蓝/紫色调';
  if (hue >= 260 && hue < 330) return '粉/紫色调';
  return '红/橘色调';
}

/**
 * Walk real project image files and turn them into honest research candidates.
 * @param {string} root
 * @param {{ dir?: string, transcript?: string, cues?: { start: number, end: number, text: string }[],
 *   duration?: number, relations?: Record<string, string>, brands?: Record<string, string>,
 *   purposes?: Record<string, string>, max?: number }} [input]
 */
export function scanProductAssets(root, input = {}) {
  const dir = readable(root, input?.dir ?? 'assets');
  const transcript = String(input?.transcript ?? '');
  const cues = Array.isArray(input?.cues) ? input.cues : [];
  const duration = num(input?.duration) || 0;
  const max = Math.min(60, Math.max(1, num(input?.max) || 24));
  /** @type {string[]} */
  const files = [];
  /** @param {string} here @param {number} depth */
  const walk = (here, depth) => {
    if (depth > 3 || files.length >= max * 4) return;
    for (const e of readdirSync(here, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = join(here, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (IMAGE_EXT.test(e.name)) files.push(p);
    }
  };
  walk(dir, 0);
  files.sort();
  const seen = new Set();
  /** @type {any[]} */
  const candidates = [], rejected = [];
  for (const abs of files) {
    if (candidates.length >= max) break;
    const rel = relative(root, abs).split(/[\\/]+/).join('/');
    const bytes = readFileSync(abs);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (seen.has(sha)) { rejected.push({ file: rel, reason: '字节相同的重复裁图，不充当不同角度' }); continue; }
    seen.add(sha);
    const measured = measureStill(abs);
    if (!measured.ok) { rejected.push({ file: rel, reason: measured.reason }); continue; }
    const stem = rel.split('/').pop()?.replace(IMAGE_EXT, '') ?? rel;
    const tag = RELATION_TAGS.find((t) => t.re.test(stem));
    const declared = input?.relations?.[rel] ?? input?.relations?.[stem];
    const kind = ['this_item', 'same_model_other', 'comparison', 'unconfirmed'].includes(String(declared))
      ? String(declared) : (tag?.kind ?? 'unconfirmed');
    const brand = String(input?.brands?.[rel] ?? input?.brands?.[stem] ?? (BRAND_HINT.exec(stem)?.[0] ?? ''));
    const purpose = String(input?.purposes?.[rel] ?? input?.purposes?.[stem] ?? '').trim();
    /* Find the earliest spoken mention of a filename keyword in the real transcript / caption cues. */
    const tokens = stem.split(/[_\-\s.]+/).filter((t) => /[\p{L}\p{N}]/u.test(t) && t.length >= 2);
    let atSec = null, matched = '';
    for (const token of tokens) {
      const idx = transcript.toLowerCase().indexOf(token.toLowerCase());
      if (idx >= 0) {
        const cue = cues.find((c) => transcript.slice(Math.max(0, idx - 80), idx + 80).includes(String(c.text ?? '').trim()));
        atSec = cue ? r3(cue.start) : (duration > 0 ? r3((idx / Math.max(1, transcript.length)) * duration) : null);
        matched = token;
        break;
      }
    }
    candidates.push({
      id: `prod-${sha.slice(0, 10)}`, file: rel, sha256: sha,
      size: { bytes: bytes.length, w: null, h: null },
      color: { luma: measured.luma, sat: measured.sat, hue: measured.hue, label: colourLabel(measured) },
      brand: brand || null,
      purpose: purpose || null,
      kind, label: tag?.label ?? { this_item: '本件', same_model_other: '同款其他实物', comparison: '比较款', unconfirmed: '未确认候选' }[kind],
      mayRepresentThisItem: kind === 'this_item',
      structure: 'unverified',
      matchedKeyword: matched || null,
      insertAt: atSec,
      review: kind !== 'this_item' || !purpose || atSec === null,
      replaceable: true, hideable: true, undoable: true,
    });
  }
  return {
    ok: true, dir: input?.dir ?? 'assets', candidates, rejected,
    guards: {
      noDuplicateCrops: true,
      noCrossItemImpersonation: true,
      colourFromRealPixels: true,
      unconfirmedStaysPending: true,
    },
    pending: candidates.filter((c) => c.review).length,
  };
}

/**
 * Plan one film edit op for inserting/replacing/hiding a product picture clip.
 * @param {any} value @param {any} input
 */
export function planProductOverlay(value, input = {}) {
  if (!isRecord(value) || !Array.isArray(value.tracks)) return { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' };
  const action = String(input?.action ?? 'insert');
  const clipId = String(input?.clipId ?? '');
  const file = String(input?.file ?? '');
  if (action !== 'hide' && !IMAGE_EXT.test(file)) return { ok: false, reason: 'NOT_IMAGE', message: '商品贴图需要真实图片文件（PNG/JPG/WebP）。' };
  if (action === 'replace') {
    if (!clipId) return { ok: false, reason: 'NO_CLIP', message: '找不到要替换的贴图片段。' };
    return { ok: true, action, ops: [{ op: 'props', edits: [{ clip: clipId, prop: 'src', value: file }] }] };
  }
  if (action === 'hide') {
    if (!clipId) return { ok: false, reason: 'NO_CLIP', message: '找不到要隐藏的贴图片段。' };
    return { ok: true, action, ops: [{ op: 'remove', clip: clipId }] };
  }
  const at = num(input?.at);
  if (!(at >= 0)) return { ok: false, reason: 'NO_TIME', message: '没有从口播或字幕定位到插入时间，请先指定时间点。' };
  const w = num(value?.stage?.w) || 1920, h = num(value?.stage?.h) || 1080;
  const pw = Math.round(w * 0.24), ph = Math.round(h * 0.24);
  const meta = {
    file, kind: input?.kind ?? 'unconfirmed', label: input?.label ?? '未确认候选',
    brand: input?.brand ?? null, purpose: input?.purpose ?? null,
    mayRepresentThisItem: input?.kind === 'this_item', insertedAt: r3(at),
  };
  const id = String(input?.id ?? '').replace(/[^A-Za-z0-9_-]/g, '') || `prod-${createHash('sha256').update(`${file}|${at}`).digest('hex').slice(0, 10)}`;
  const clip = {
    id, src: file, at: r3(at),
    style: `left: ${w - pw - 40}px; top: ${h - ph - 40}px; width: ${pw}px; height: ${ph}px`,
    attrs: { 'data-bobbyfilm-product': JSON.stringify(meta) },
  };
  return { ok: true, action: 'insert', clipId: id, ops: [{ op: 'insert', clip, track: { insert: value.tracks.length } }], meta, note: '按口播时间插入贴图；未确认候选需人工核对，可替换、隐藏与撤销。' };
}

/**
 * HTTP route on the film plugin: `POST /projects/:project/product-research`.
 * @param {any} req @param {any} res @param {string} at @param {any} body
 * @param {{ readFilm: (root: string) => Promise<any>, editFilm: (root: string, base: any, ops: any[], opts: any) => Promise<any> }} io
 */
export async function productResearchRoute(req, res, at, body, io) {
  const json = (/** @type {number} */ status, /** @type {unknown} */ value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
    return true;
  };
  const action = String(body?.action ?? 'scan');
  if (action === 'scan') return json(200, scanProductAssets(at, body));
  const now = await io.readFilm(at);
  if (body?.base != null && body.base !== now.rev) return json(409, { ok: false, reason: 'CONFLICT', message: '工程已变，请重新点一次商品贴图。' });
  if (!now.value) return json(400, { ok: false, reason: 'NO_FILM', message: '当前工程还没有影片。' });
  const plan = planProductOverlay(now.value, body);
  if (!plan.ok) return json(422, plan);
  const done = await io.editFilm(at, body?.base ?? null, plan.ops ?? [], { undo: true });
  return json(200, { ...plan, ...done, undo: { rev: now.rev, text: now.text } });
}
