// @ts-check
/**
 * Batch 5 · Host video auto-cut integration.
 *
 * The seven review links (grouping, rough cut, captions, look, sound, product research, delivery check) turn
 * checkable suggestions into editable project state. Nothing here destroys source media, invents observed facts,
 * or silently accepts an ambiguous suggestion: every item carries a reason, timecode and review flag, and can be
 * accepted, restored or undone from the project.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';
import { planDuckingKeys } from './voice-detect.mjs';

export const HOST_AUTOCUT_FILE = 'host-autocut.json';
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const clamp = (/** @type {number} */ n, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, n));
/** @param {any} res @param {number} status @param {unknown} body */
const jsonThenTrue = (res, status, body) => { json(res, status, body); return true; };
const hostPath = (/** @type {string} */ root) => join(root, HOST_AUTOCUT_FILE);

/** @param {string} s */
function tokens(s) {
  const low = String(s || '').toLowerCase();
  const words = low.match(/[a-z0-9]+|[\u4e00-\u9fff]/g) || [];
  /** @type {Record<string, number>} */
  const out = {};
  for (const w of words) out[w] = (out[w] || 0) + 1;
  return out;
}
/** @param {string} a @param {string} b */
function similarity(a, b) {
  const x = tokens(a), y = tokens(b);
  const ka = Object.keys(x);
  if (!ka.length) return 0;
  let hit = 0, total = 0;
  for (const k of ka) { total += x[k]; if (y[k]) hit += Math.min(x[k], y[k]); }
  return total ? hit / total : 0;
}
/** @param {unknown} v */
function stamp(v) {
  if (typeof v !== 'string' || !v.trim()) return NaN;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : NaN;
}

/**
 * Grouping suggestion: merge only on shared product, language, close recording time and matching speech, or on an
 * explicit user pair. Shoot order alone is never a reason to merge; `standalone` items stay separate (e.g. 0759 and
 * 0760 must remain independently usable films). Everything else is a reviewable split/merge suggestion.
 * @param {any[]} items @param {{ mergeSimilarity?: number, maxGapMin?: number, mergeIds?: string[] }} [opts]
 */
export function groupAssets(items, opts = {}) {
  const list = (Array.isArray(items) ? items : []).filter(isRecord);
  const threshold = clamp(num(opts.mergeSimilarity) || 0.78, 0.5, 0.99);
  const maxGap = clamp(num(opts.maxGapMin) || 20, 1, 240) * 60_000;
  const explicit = new Set(Array.isArray(opts.mergeIds) ? opts.mergeIds.map(String) : []);
  /** @type {any[]} */
  const groups = list.map((it, i) => ({
    id: `g${i + 1}`,
    members: [String(it.id ?? it.file ?? `item-${i + 1}`)],
    basis: ['source'],
    confidence: 1,
    review: false,
    reason: '单条素材保留原始来源，可与同款合并或拆分',
    sources: [String(it.file ?? it.id ?? '')],
    standalone: it.standalone === true,
  }));
  /** @type {any[]} */
  const suggestions = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j], ga = groups[i], gb = groups[j];
      const aid = ga.members[0], bid = gb.members[0];
      const sameProduct = String(a.product ?? '') && a.product === b.product;
      const sameLang = !a.language || !b.language || a.language === b.language;
      const ta = stamp(a.recordedAt), tb = stamp(b.recordedAt);
      const close = Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) <= maxGap;
      const sim = similarity(a.transcript ?? '', b.transcript ?? '');
      const forced = explicit.has(`${aid}|${bid}`) || explicit.has(`${bid}|${aid}`);
      const blocked = a.standalone === true || b.standalone === true || a.product !== b.product || (a.language && b.language && a.language !== b.language);
      if (blocked) {
        suggestions.push({ action: 'keep-separate', targets: [aid, bid], reason: '独立成片或商品/语言不同，不按拍摄顺序合并', confidence: 0.95, review: false });
        continue;
      }
      const ok = forced || (sameProduct && sameLang && close && sim >= threshold);
      if (ok && ga.members.length === 1 && gb.members.length === 1) {
        ga.members.push(...gb.members);
        ga.sources.push(...gb.sources);
        ga.basis.push(forced ? 'manual' : 'speech', 'time', 'product');
        ga.confidence = forced ? 1 : r3(sim);
        ga.review = !forced;
        ga.reason = forced ? '用户指定合并，保留原文件追溯' : '同商品、同语言、相近时间与口播高度重合，可合并后手动拆分';
        gb.members = [];
        suggestions.push({ action: 'merge', targets: [aid, bid], reason: ga.reason, confidence: ga.confidence, review: ga.review });
      } else {
        suggestions.push({ action: 'review', targets: [aid, bid], reason: '口播或时间依据不足，保留素材待人工决定', confidence: r3(sim), review: true });
      }
    }
  }
  return { ok: true, groups: groups.filter((g) => g.members.length), suggestions, traceability: { fields: ['id', 'file', 'recordedAt', 'product', 'language', 'transcript'], sourceMediaUntouched: true } };
}

/**
 * Turn rough-cut flags into editable cut points. Complete questions and correct answers stay, silent upper-body
 * demonstrations that convey ratio or carry stay, and low-confidence flags default to review/keep.
 * @param {any[]} suggestions @param {{ reviewThreshold?: number, durationMs?: number }} [opts]
 */
export function planRoughCut(suggestions, opts = {}) {
  const threshold = clamp(num(opts.reviewThreshold) || 0.75, 0.5, 0.99);
  const limit = num(opts.durationMs) > 0 ? num(opts.durationMs) : Infinity;
  const KEEP = new Set(['KEEP_COMPLETE_QA', 'KEEP_SILENT_DISPLAY', 'LOW_CONFIDENCE_REVIEW']);
  /** @type {any[]} */
  const points = [];
  for (const [i, s] of (Array.isArray(suggestions) ? suggestions : []).filter(isRecord).entries()) {
    const startMs = clamp(num(s.startMs), 0, limit);
    const endMs = clamp(num(s.endMs), startMs, limit);
    if (!(endMs > startMs)) continue;
    const ctx = isRecord(s.context) ? s.context : {};
    const conf = Number.isFinite(num(s.confidence)) ? num(s.confidence) : 0.6;
    let action = 'remove', reason = String(s.reason ?? '可回看的删留建议');
    if (ctx.completeQuestion === true || ctx.correctAnswer === true) { action = 'keep'; reason = '保留完整提问与正确回答'; }
    else if (ctx.upperBodyDisplay === true && (ctx.showsRatio === true || ctx.showsCarry === true)) { action = 'keep'; reason = '上身展示交代比例或背法，即使无口播也保留'; }
    else if (conf < threshold) { action = 'review'; reason = '存疑片段默认保留，可回看后决定'; }
    if (KEEP.has(reason)) action = 'keep';
    points.push({
      id: String(s.id ?? `rc-${i + 1}`),
      file: String(s.file ?? ''),
      startMs: r3(startMs), endMs: r3(endMs),
      category: String(s.category ?? 'pause'),
      reason, action,
      confidence: r3(conf),
      evidence: String(s.evidence ?? 'program'),
      keepByDefault: action !== 'remove',
      destructive: false,
      undoable: true,
      accepted: false,
    });
  }
  const summary = {
    remove: points.filter((p) => p.action === 'remove').length,
    keep: points.filter((p) => p.action === 'keep').length,
    review: points.filter((p) => p.action === 'review').length,
  };
  return { ok: true, points, summary, recomputeCaptions: true, sourceMediaUntouched: true };
}

/**
 * Given the accepted cut points, shift a caption time back to the retained-film timeline. Earlier accepted
 * removals shift later times; rejected/restored points have no effect.
 * @param {any[]} points @param {string[]} acceptedIds @param {number} tMs
 */
export function mapCaptionTime(points, acceptedIds, tMs) {
  const accepted = new Set(acceptedIds.map(String));
  let shift = 0;
  for (const p of (Array.isArray(points) ? points : []).filter(isRecord)) {
    if (!accepted.has(String(p.id))) continue;
    const s = num(p.startMs), e = num(p.endMs);
    if (!(e > s)) continue;
    if (tMs >= e) shift += e - s;
    else if (tMs > s) shift += tMs - s;
  }
  return r3(Math.max(0, num(tMs) - shift));
}

/**
 * Cross-check recognized cues against the user's TXT script and brand/product glossary. Preserves the spoken
 * wording and line breaks of retained cues; never guesses a word, never emits an empty cue, and marks digits,
 * amounts, years, negations and glossary terms for listening review when they disagree.
 * @param {{ recognized?: any[], txt?: string, glossary?: string[] }} input
 */
export function crossCheckCaptions(input) {
  const txt = String(input?.txt ?? '');
  /** @type {string[]} */
  const glossary = (Array.isArray(input?.glossary) ? input.glossary : []).filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim());
  const cues = (Array.isArray(input?.recognized) ? input.recognized : []).filter(isRecord).map((c, i) => {
    const text = String(c.text ?? '').trim();
    if (!text) return { id: String(c.id ?? `cue-${i + 1}`), start: num(c.start), end: num(c.end), text: '', status: 'empty', issues: [], confirmed: false, review: true };
    /** @type {any[]} */
    const issues = [];
    const check = (kind, re) => {
      for (const m of text.match(re) || []) {
        if (!txt.includes(m)) issues.push({ type: kind, term: m });
      }
    };
    check('number', /\d+(?:\.\d+)?|[一二三四五六七八九十百千万两零〇佰仟]+(?=元|块|万|千|年|个|件|天|次)/g);
    check('amount', /(?:¥|￥)\s*\d+(?:\.\d+)?|[0-9一二三四五六七八九十百千万两零〇佰仟]+(?:\.\d+)?\s*(?:元|块|万|千)/g);
    check('year', /(?:19|20)\d{2}\s*年?/g);
    check('negation', /不|没|无|别|非|未|never|not|no\b/gi);
    for (const term of glossary) if (text.includes(term) && !txt.includes(term)) issues.push({ type: 'glossary', term });
    return {
      id: String(c.id ?? `cue-${i + 1}`),
      start: num(c.start), end: num(c.end), text,
      status: issues.length ? 'review' : 'ok',
      issues, confirmed: false, review: issues.length > 0,
      timecode: r3(num(c.start)),
      expect: issues.length ? '回听确认，不猜词' : '',
    };
  });
  return { ok: true, cues, pending: cues.filter((c) => c.status !== 'ok').length, originalWordingPreserved: true };
}

/**
 * Conservative picture parameters derived from measured reference/target values. Beauty is capped so skin
 * texture, hardware and fingers are never smoothed away; the opening question keeps the host on screen.
 * @param {{ skin?: any, bag?: any, exposure?: number, target?: any }} reference @param {any} [opts]
 */
export function planHostLook(reference, opts = {}) {
  const ref = isRecord(reference) ? reference : {};
  const target = isRecord(ref.target) ? ref.target : {};
  const delta = (k, fallback = 0) => num(target[k]) - num(ref[k]) || fallback;
  const exposure = clamp(num(target.exposure) - num(ref.exposure), -0.8, 0.8);
  const l = num(ref.skin?.l) ? num(target.skin?.l) - num(ref.skin?.l) : delta('l');
  const a = num(ref.skin?.a) ? num(target.skin?.a) - num(ref.skin?.a) : delta('a');
  const adjust = {
    exposure: r3(exposure),
    contrast: 0,
    saturation: clamp(r3(num(target.saturation) - num(ref.saturation)), -8, 8),
    temperature: clamp(r3(l), -8, 8),
    tint: clamp(r3(a), -8, 8),
    stabilization: opts.stabilize === true,
  };
  const strength = clamp(num(opts.beautyStrength), 0, 0.15);
  return {
    ok: true, adjust,
    beauty: { strength: r3(strength), reason: strength > 0 ? '轻量美颜，上限 0.15，保留皮纹、五金、手指与面部细节' : '默认不做磨皮，保留皮纹、五金与手指' },
    guardrails: { openingQuestionKeepHost: true, forcedBagInsert: false, skinAndBagColorChecked: isRecord(ref.skin) && isRecord(ref.bag) },
  };
}

/**
 * Sound parameters: independent voice/music/SFX tracks, real speech spans turned into ducking keyframes,
 * plus de-noise and natural fade-out. Returns parameters and checks, never claims audio was already rendered.
 * @param {{ spans?: any[], duration?: number }} input @param {any} [opts]
 */
export function planHostAudio(input, opts = {}) {
  const spans = (Array.isArray(input?.spans) ? input.spans : []).map((s) => {
    if (Array.isArray(s) && s.length >= 2) return { from: num(s[0]), to: num(s[1]) };
    if (isRecord(s)) return { from: num(s.from), to: num(s.to) };
    return null;
  }).filter((s) => s && Number.isFinite(s.from) && Number.isFinite(s.to) && s.from >= 0 && s.to > s.from);
  const ducking = planDuckingKeys(spans, { duration: num(input?.duration) || undefined });
  return {
    ok: true,
    tracks: ['voice', 'music', 'sfx'],
    voice: { denoise: 'afftdn=nf=-25', deesser: true, farMicCompensation: opts.farMic === true },
    music: { duckingKeys: ducking.keys || [], fadeOutSec: clamp(num(opts.fadeOutSec) || 0.8, 0.2, 3) },
    sync: { processingLatencyMs: 0, checkSeams: true, checkLastSentence: true },
    speechSpans: ducking.speechSpans.length,
  };
}

/**
 * Product research insertion: every candidate needs source and purpose, is labelled by whether it is this exact
 * item, a same-model other实物, a comparison, or unconfirmed, and duplicate crops are rejected.
 * @param {{ research?: any[], transcript?: string }} input
 */
export function planProductInsert(input) {
  const seen = new Set();
  /** @type {any[]} */
  const inserts = [], rejected = [];
  const transcript = String(input?.transcript ?? '');
  for (const [i, r] of (Array.isArray(input?.research) ? input.research : []).filter(isRecord).entries()) {
    const id = String(r.id ?? `p-${i + 1}`);
    const kind = ['this_item', 'same_model_other', 'comparison', 'unconfirmed'].includes(String(r.kind)) ? String(r.kind) : 'unconfirmed';
    if (typeof r.source !== 'string' || !r.source.trim() || typeof r.purpose !== 'string' || !r.purpose.trim()) {
      rejected.push({ id, reason: '缺来源或用途，不插入时间线' });
      continue;
    }
    const cropKey = String(r.cropKey ?? `${r.source}|${r.crop ?? ''}`);
    if (seen.has(cropKey)) { rejected.push({ id, reason: '同一裁图重复，不充当不同角度' }); continue; }
    seen.add(cropKey);
    const keyword = typeof r.keyword === 'string' && r.keyword.trim() ? r.keyword.trim() : '';
    const at = keyword && transcript.includes(keyword) ? transcript.indexOf(keyword) : null;
    inserts.push({
      id, source: r.source, purpose: r.purpose, kind,
      label: { this_item: '本件', same_model_other: '同款其他实物', comparison: '比较款', unconfirmed: '未确认候选' }[kind],
      mayRepresentThisItem: kind === 'this_item',
      insertAt: at,
      review: kind !== 'this_item' || at === null,
      replaceable: true, hideable: true, undoable: true,
    });
  }
  return { ok: true, inserts, rejected, guards: { noDuplicateCrops: true, noCrossItemImpersonation: true } };
}

/**
 * Delivery check findings: locate issues to film + timecode, record which evidence was actually used, and keep
 * unfinished checks marked pending instead of calling them passed.
 * @param {{ items?: any[], unrunChecks?: string[] }} input
 */
export function planDeliveryCheck(input) {
  const EVIDENCE = new Set(['program', 'frame-sample', 'continuous-watch', 'subjective-listen', 'user-confirmed']);
  const findings = (Array.isArray(input?.items) ? input.items : []).filter(isRecord).map((f, i) => {
    const ev = typeof f.evidence === 'string' && EVIDENCE.has(f.evidence) ? f.evidence : null;
    return {
      id: String(f.id ?? `dc-${i + 1}`),
      kind: String(f.kind ?? 'abrupt_cut'),
      file: String(f.file ?? ''),
      startMs: num(f.startMs), endMs: num(f.endMs),
      note: String(f.note ?? ''),
      evidence: ev,
      status: ev ? 'flagged' : 'pending',
      canLocate: true, canAnnotate: true, canFilter: true,
    };
  });
  const unrunChecks = (Array.isArray(input?.unrunChecks) ? input.unrunChecks : []).filter((x) => typeof x === 'string');
  return {
    ok: true, findings,
    pending: findings.filter((f) => f.status === 'pending').length + unrunChecks.length,
    unrunChecks,
    evidenceBoundary: ['程序检测', '抽帧', '连续观看', '主观听音', '用户认可'],
  };
}

/** @param {string} root */
export async function readHostAutocut(root) {
  try {
    const raw = JSON.parse(await readFile(hostPath(root), 'utf8'));
    return isRecord(raw) ? { ok: true, doc: raw } : { ok: true, doc: null };
  } catch (e) {
    if (/** @type {any} */ (e)?.code === 'ENOENT') return { ok: true, doc: null };
    return { ok: false, reason: String(/** @type {any} */ (e)?.message ?? e) };
  }
}

const STAGES = {
  group: groupAssets,
  'rough-cut': planRoughCut,
  captions: crossCheckCaptions,
  look: planHostLook,
  audio: planHostAudio,
  products: planProductInsert,
  'delivery-check': planDeliveryCheck,
};

/**
 * Run one stage or all seven, persisting the result in `host-autocut.json` so it survives project reopen while
 * every suggestion remains editable. Decisions on rough-cut points can be accepted, restored or undone.
 * @param {any} req @param {any} res @param {string} root @param {string} rest
 */
export async function hostAutocutRoute(req, res, root, rest) {
  if (rest !== 'host-autocut' && !rest.startsWith('host-autocut/')) return false;
  const parts = rest.split('/').filter(Boolean);
  if (parts.length === 1) {
    if (req.method === 'GET') return jsonThenTrue(res, 200, await readHostAutocut(root));
    if (req.method === 'POST') {
      const body = await readJson(req);
      if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
      const stage = String(body.stage ?? '');
      const input = isRecord(body.input) ? body.input : {};
      /** @type {any} */
      let result;
      if (stage === 'all') {
        result = {};
        for (const [name, fn] of Object.entries(STAGES)) {
          result[name] = fn(Object.prototype.hasOwnProperty.call(input, name) ? input[name] : input);
        }
      } else if (Object.prototype.hasOwnProperty.call(STAGES, stage)) {
        result = /** @type {any} */ (STAGES[/** @type {keyof typeof STAGES} */ (stage)])(input);
      } else throw new HttpError(422, `unknown stage: ${stage}`);
      if (body.save !== false) {
        const doc = {
          version: 1, savedAt: new Date().toISOString(), stage,
          result, decisions: isRecord(body.decisions) ? body.decisions : {},
        };
        await mkdir(dirname(hostPath(root)), { recursive: true });
        await writeAtomic(hostPath(root), `${JSON.stringify(doc, null, 2)}\n`);
      }
      return jsonThenTrue(res, 200, { ok: true, stage, result });
    }
  }
  if (parts[1] === 'decision' && parts.length === 2 && req.method === 'POST') {
    const saved = await readHostAutocut(root);
    if (!saved.ok || !saved.doc) throw new HttpError(422, 'NO_HOST_AUTOCUT');
    const body = await readJson(req);
    const pointId = String(body?.pointId ?? '');
    const decision = String(body?.decision ?? '');
    if (!pointId || !['accept', 'restore', 'undo'].includes(decision)) throw new HttpError(400, 'pointId and decision');
    const points = saved.doc.result?.['rough-cut']?.points || [];
    if (!points.some((/** @type {any} */ p) => String(p.id) === pointId)) throw new HttpError(422, 'UNKNOWN_POINT');
    const decisions = { ...(isRecord(saved.doc.decisions) ? saved.doc.decisions : {}), [pointId]: decision };
    const doc = { ...saved.doc, decisions, savedAt: new Date().toISOString() };
    await writeAtomic(hostPath(root), `${JSON.stringify(doc, null, 2)}\n`);
    return jsonThenTrue(res, 200, { ok: true, pointId, decision, decisions, undoable: true });
  }
  return false;
}
