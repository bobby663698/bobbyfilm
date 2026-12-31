// @ts-check
/**
 * Batch 5 · Host video auto-cut integration.
 *
 * The seven review links (grouping, rough cut, captions, look, sound, product research, delivery check) turn
 * checkable suggestions into editable project state. Nothing here destroys source media, invents observed facts,
 * or silently accepts an ambiguous suggestion: every item carries a reason, timecode and review flag, and can be
 * accepted, restored or undone from the project.
 */
import { Worker } from 'node:worker_threads';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { writeAtomic } from 'bobbyfilm/plugin-server';
import { planDuckingKeys } from './voice-detect.mjs';
import { ffmpegBin } from './ffmpeg-bin.mjs';
import { inside, readable } from './project-paths.mjs';
import { readVtt } from '../../src/webvtt.mjs';
import { measurePicture, measureAudio, scanDelivery } from './host-media-analyze.mjs';
import { trackMask } from './mask-tracking.mjs';
import { detectScenes, detectBeats } from './shot-detect.mjs';
import { planFilmSplit, applyFilmSplit, undoFilmSplit } from './film-split.mjs';
import { proposeCueLayout, analyzeAudio } from './host-review-advisor.mjs';


let reviewInFlight = false;

/** @param {string} file @param {any} options @returns {Promise<any>} */
async function reviewOffThread(file, options) {
  if (reviewInFlight) throw new HttpError(409, 'REVIEW_BUSY');
  reviewInFlight = true;
  try {
    return await new Promise((resolveResult, reject) => {
      const worker = new Worker(new URL('./host-review-advisor-worker.mjs', import.meta.url), {
        workerData: { file, options }, execArgv: [],
      });
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('REVIEW_WORKER_EXIT')));
      worker.once('message', msg => {
        if (msg.error) reject(new Error(msg.error));
        else resolveResult(msg.result);
      });
    });
  } catch (e) {
    throw new HttpError(422, e instanceof Error ? e.message : String(e));
  } finally { reviewInFlight = false; }
}

/** @param {string} root @param {string} file @param {any} input */
async function reviewTranscript(root, file, input) {
  if (input.transcript === false) return { limit: 'TRANSCRIPT_DISABLED' };
  if (typeof input.transcript === 'string' && input.transcript.trim()) return { path: readPath(root, input.transcript) };
  if (input.autoTranscript === false) return { limit: 'TRANSCRIPT_DISABLED' };
  const stem = basename(file, extname(file)).toLowerCase();
  if (typeof input.captionPath === 'string' && input.captionPath.trim()) {
    const cap = input.captionPath;
    return stem === basename(cap, extname(cap)).toLowerCase() && /\.(srt|vtt)$/i.test(cap)
      ? { path: readPath(root, cap) } : { limit: 'CAPTION_NAME_MISMATCH' };
  }
  const files = await readdir(dirname(file), { withFileTypes: true });
  const matches = files.filter(e => e.isFile() && /\.(srt|vtt)$/i.test(e.name)
    && basename(e.name, extname(e.name)).toLowerCase() === stem);
  if (matches.length !== 1) return { limit: matches.length ? 'AMBIGUOUS_TRANSCRIPT' : undefined };
  return { path: readPath(root, relative(root, join(dirname(file), matches[0].name))) };
}

const FILM_FILE = 'bobbyfilm.html';

export const HOST_AUTOCUT_FILE = 'host-autocut.json';
/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
/** @param {string} root @param {string} rel @returns {string} */
const readPath = (root, rel) => /** @type {string} */ (readable(root, rel));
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

/** Topic phrase inferred from a real filename such as `05_0759_Lady Dior_名字的来历.mp4`. */
/** @param {string} file */
export function topicOf(file) {
  const parts = String(file ?? '').replace(/\.[^.]+$/, '').split(/[_\-\s]+/).filter(Boolean);
  return parts.length >= 4 ? parts.slice(3).join('_') : (parts.at(-1) ?? '');
}
/** Product phrase inferred from a real filename or the explicit field. */
/** @param {any} item */
export function productOf(item) {
  if (String(item?.product ?? '').trim()) return String(item.product).trim();
  const parts = String(item?.file ?? '').replace(/\.[^.]+$/, '').split(/[_\-\s]+/).filter(Boolean);
  return parts.length >= 3 ? parts.slice(2, 3).join('') : '';
}
/**
 * Grouping suggestion: merge only on shared product, language, close recording time and matching speech, or on an
 * explicit user pair. Shoot order alone is never a reason to merge. Standalone films (0759/0760: distinct topics,
 * self-contained openings and endings) are recognised from the records themselves, not pre-filled by the caller.
 * Every group also records its role (主拍 / 补拍 / 重拍 / 同款不同语言) and supports manual split/merge/regroup.
 * @param {any[]} items @param {{ mergeSimilarity?: number, maxGapMin?: number, mergeIds?: string[] }} [opts]
 */
/** @param {any} items @param {any} [opts] */
export function groupAssets(items, opts = {}) {
  const list = (Array.isArray(items) ? items : []).filter(isRecord);
  const threshold = clamp(num(opts.mergeSimilarity) || 0.78, 0.5, 0.99);
  const maxGap = clamp(num(opts.maxGapMin) || 20, 1, 240) * 60_000;
  const explicit = new Set(Array.isArray(opts.mergeIds) ? opts.mergeIds.map(String) : []);
  const product = list.map(productOf);
  const topic = list.map((it) => topicOf(it.file));
  /** Whether a record looks like a self-contained film (full opening + closing cues and sufficient length). */
  const complete = (/** @type {any} */ it) => Boolean(
    (it.firstCue && it.lastCue) || (num(it.media?.durationMs) >= 12_000 && num(it.cueCount) >= 5)
    || (num(it.durationMs) >= 12_000 && String(it.transcript ?? '').length >= 60),
  );
  /** @type {any[]} */
  const groups = list.map((it, i) => {
    const ownProduct = product[i], ownTopic = topic[i];
    const peers = list.filter((_, j) => j !== i);
    const sameProductPeers = peers.filter((p, j) => productOf(p) === ownProduct && String(p.language ?? '') === String(it.language ?? ''));
    const similarSpeech = sameProductPeers.some((p) => similarity(String(it.transcript ?? ''), String(p.transcript ?? '')) >= threshold);
    const distinctTopic = Boolean(ownTopic) && sameProductPeers.some((p) => topicOf(p.file) && topicOf(p.file) !== ownTopic);
    const autoStandalone = it.standalone === true || (!similarSpeech && distinctTopic && complete(it));
    const role = it.role
      || (autoStandalone ? '独立成片'
        : String(it.language ?? '') && peers.some((p) => productOf(p) === ownProduct && p.language && p.language !== it.language) ? '同款不同语言'
          : similarSpeech ? '重拍'
            : num(it.media?.durationMs) >= 20_000 || num(it.durationMs) >= 20_000 ? '主拍'
              : sameProductPeers.length ? '补拍' : '独立成片');
    return {
      id: `g${i + 1}`,
      members: [String(it.id ?? it.file ?? `item-${i + 1}`)],
      basis: ['source'],
      confidence: 1,
      review: false,
      reason: autoStandalone ? '口播与主题独立且首尾完整，自动识别为独立成片，可手动拆分或合并' : '单条素材保留原始来源，可与同款合并或拆分',
      sources: [String(it.file ?? it.id ?? '')],
      standalone: autoStandalone,
      role,
      product: ownProduct,
      topic: ownTopic,
      manualRegroup: true,
    };
  });
  /** @type {any[]} */
  const suggestions = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j], ga = groups[i], gb = groups[j];
      const aid = ga.members[0], bid = gb.members[0];
      const sameProduct = Boolean(product[i]) && product[i] === product[j];
      const sameLang = !a.language || !b.language || a.language === b.language;
      const ta = stamp(a.recordedAt), tb = stamp(b.recordedAt);
      const close = Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) <= maxGap;
      const sim = similarity(a.transcript ?? '', b.transcript ?? '');
      const forced = explicit.has(`${aid}|${bid}`) || explicit.has(`${bid}|${aid}`);
      const blocked = !forced && (groups[i].standalone || groups[j].standalone || a.standalone === true || b.standalone === true
        || product[i] !== product[j] || (a.language && b.language && a.language !== b.language));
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
 * Detect real waste spans from the source video's own audio/picture: silence (slate / silent rehearsal), black frames
 * and abrupt scene changes. Returns suggestions with measured timecodes for `planRoughCut`; nothing is deleted here.
 * @param {string} file @param {{ ffmpeg?: string, minSilenceSec?: number }} [opts]
 */
export function detectRoughCutsFromMedia(file, opts = {}) {
  const ffmpeg = opts.ffmpeg || ffmpegBin();
  const minSilence = clamp(num(opts.minSilenceSec) || 0.6, 0.2, 10);
  const run = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'info', '-i', file,
    '-af', `silencedetect=noise=-35dB:d=${minSilence}`,
    '-vf', 'blackdetect=d=0.2:pix_th=0.10',
    '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180000 });
  const text = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  if (run.error) return { ok: false, reason: String(run.error.message || run.error), suggestions: [] };
  if (run.status !== 0) return { ok: false, reason: text.trim().split(/\r?\n/).at(-1) || `ffmpeg exited ${run.status}`, suggestions: [] };
  /** @type {any[]} */
  const suggestions = [];
  let silenceStart = null;
  for (const line of text.split(/\r?\n/)) {
    const s = line.match(/silence_start:\s*(\d+(?:\.\d+)?)/);
    if (s) { silenceStart = Number(s[1]); continue; }
    const e = line.match(/silence_end:\s*(\d+(?:\.\d+)?)/);
    if (e && silenceStart !== null) {
      const end = Number(e[1]);
      if (end > silenceStart) suggestions.push({
        id: `silence-${suggestions.length + 1}`, file,
        startMs: r3(silenceStart * 1000), endMs: r3(end * 1000),
        category: silenceStart < 2 ? 'opening-pause' : 'pause',
        reason: silenceStart < 2 ? '开头静音或起手空白（实测静音），默认待看，保护有效首句' : '实测无声片段，可能是试背或停顿',
        confidence: 0.9, evidence: 'ffmpeg:silencedetect',
        context: { upperBodyDisplay: false, openingProtection: silenceStart < 2 },
      });
      silenceStart = null;
    }
    const b = line.match(/black_start:\s*(\d+(?:\.\d+)?).*black_end:\s*(\d+(?:\.\d+)?)/);
    if (b) {
      const from = Number(b[1]), to = Number(b[2]);
      if (to > from) suggestions.push({
        id: `black-${suggestions.length + 1}`, file,
        startMs: r3(from * 1000), endMs: r3(to * 1000),
        category: 'black', reason: '实测黑帧或镜头切换遮挡', confidence: 0.85,
        evidence: 'ffmpeg:blackdetect', context: {},
      });
    }
  }
  const audio = analyzeAudio(file);
  if (audio.ok) {
    for (const [i, e] of (audio.early ?? []).entries()) suggestions.push({
      id: `slate-burst-${i + 1}`, file,
      startMs: r3(e.start * 1000), endMs: r3(e.end * 1000),
      category: 'slate',
      reason: `实测开头 ${e.start.toFixed(2)}–${e.end.toFixed(2)} 秒孤立短声，随后 ${(e.next - e.end).toFixed(2)} 秒停顿再起声；区分场外口令与有效首句，默认待看`,
      confidence: 0.8, evidence: 'ffmpeg:rms-burst',
      context: { completeQuestion: false, openingProtection: true, autoDetectedBurst: true },
    });
  }
  return { ok: true, suggestions, source: file, audioBursts: audio.ok ? audio.early : [], rmsThresholdDbfs: audio.ok ? audio.rms_threshold_dbfs : null };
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
    else if (s.category === 'slate' || s.category === 'opening-pause' || ctx.openingProtection === true) {
      if (ctx.userConfirmedSlate === true) { action = 'remove'; reason = '人工确认的开拍口令，按已核对时间点处理'; }
      else { action = 'review'; reason = '开场疑似口令或空白，默认待看，保护有效首句与提问画面'; }
    }
    else if (conf < threshold) { action = 'review'; reason = '存疑片段默认保留，可回看后决定'; }
    if (s.allowAutoCut === false || s.state === 'review') action = 'review';
    if (KEEP.has(reason) || s.state === 'protect') action = 'keep';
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
 * @param {{ recognized?: any[], txt?: string, glossary?: string[], crossTerms?: string[], independent?: boolean, referenceSource?: string }} input
 */
/** @param {any} input */
export function crossCheckCaptions(input) {
  const txt = String(input?.txt ?? '');
  const independent = input?.independent !== undefined ? input.independent === true : txt.trim().length > 0;
  const referenceSource = String(input?.referenceSource ?? '').trim() || (independent ? 'user-txt' : 'none');
  /** @type {string[]} */
  const glossary = (/** @type {any[]} */ (Array.isArray(input?.glossary) ? input.glossary : [])).filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim());
  /** @type {string[]} */
  const crossTerms = (/** @type {any[]} */ (Array.isArray(input?.crossTerms) ? input.crossTerms : [])).filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim());
  const cues = (/** @type {any[]} */ (Array.isArray(input?.recognized) ? input.recognized : [])).filter(isRecord).map((c, i) => {
    const text = String(c.text ?? '').trim();
    if (!text) return { id: String(c.id ?? `cue-${i + 1}`), start: num(c.start), end: num(c.end), text: '', status: 'empty', issues: [], confirmed: false, review: true };
    /** @type {any[]} */
    const issues = [];
    const check = (/** @type {string} */ kind, /** @type {RegExp} */ re) => {
      for (const m of text.match(re) || []) {
        if (independent && !txt.includes(m)) issues.push({ type: kind, term: m });
      }
    };
    if (independent) {
      check('number', /\d+(?:\.\d+)?|[一二三四五六七八九十百千万两零〇佰仟]+(?=元|块|万|千|年|个|件|天|次)/g);
      check('amount', /(?:¥|￥)\s*\d+(?:\.\d+)?|[0-9一二三四五六七八九十百千万两零〇佰仟]+(?:\.\d+)?\s*(?:元|块|万|千)/g);
      check('year', /(?:19|20)\d{2}\s*年?/g);
      check('negation', /不|没|无|别|非|未|never|not|no\b/gi);
      for (const term of glossary) if (text.includes(term) && !txt.includes(term)) issues.push({ type: 'glossary', term });
    }
    /* Brand/product glossary and cross-film terms are independent sources even without a user TXT script. */
    for (const term of glossary) if (text.includes(term) && crossTerms.length && !crossTerms.includes(term)) issues.push({ type: 'glossary', term });
    const status = issues.length ? 'review' : independent ? 'ok' : 'unverified';
    return {
      id: String(c.id ?? `cue-${i + 1}`),
      start: num(c.start), end: num(c.end), text,
      status,
      issues, confirmed: false, review: issues.length > 0,
      timecode: r3(num(c.start)),
      expect: issues.length ? '回听确认，不猜词' : independent ? '' : '无独立原声识别或用户 TXT，未完成校对',
    };
  });
  return {
    ok: true, cues, pending: cues.filter((/** @type {any} */ c) => c.status !== 'ok').length,
    originalWordingPreserved: true, independent, referenceSource,
  };
}

/** Parse a real WebVTT or SRT caption file into `{ id, start, end, text }` cues (seconds). */
/** @param {string} text */
export function parseCaptionCues(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (/^WEBVTT/i.test(raw)) {
    return (readVtt(raw).cues ?? []).map((c, i) => ({
      id: String(c.id || `cue-${i + 1}`), start: num(c.start), end: num(c.end), text: String(c.text ?? '').trim(),
    }));
  }
  const stamp = (/** @type {string} */ s) => {
    const m = /^(\d+):(\d{1,2}):(\d{2})[,.](\d{1,3})/.exec(s.trim());
    return m ? ((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4].padEnd(3, '0').slice(0, 3)) / 1000 : NaN;
  };
  /** @type {Array<{ id: string, start: number, end: number, text: string }>} */
  const out = [];
  for (const block of raw.split(/\n{2,}/).filter(Boolean)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->').map(stamp);
    const textLines = lines.slice(at + 1).join(' ').trim();
    if (Number.isFinite(a) && Number.isFinite(b) && textLines) out.push({ id: String(lines[0]?.trim() || `cue-${out.length + 1}`), start: a, end: b, text: textLines });
  }
  return out;
}

/**
 * Cross-check real captions against an independent user TXT / ASR script and a brand glossary:
 * numbers, amounts, years, negations, glossary terms and missing sentences are flagged for listening review.
 * Without an independent source, nothing is marked `ok` (no self-comparison false pass).
 * @param {{ cues?: any[], txt?: string, glossary?: string[], crossTerms?: string[], independent?: boolean }} input
 */
export function planCaptionProofread(input = {}) {
  const cues = Array.isArray(input?.cues) ? input.cues : [];
  const txt = String(input?.txt ?? '');
  const checked = crossCheckCaptions({ recognized: cues, txt, glossary: input?.glossary, crossTerms: input?.crossTerms, independent: input?.independent });
  const normalize = (/** @type {string} */ s) => String(s ?? '').replace(/[\s，,。.!！?？；;：:、"'“”‘’（）()【】\[\]<>]/g, '');
  const sentences = txt.split(/[。！？!?；;\n]+/).map((s) => s.trim()).filter((s) => normalize(s).length >= 4);
  const joined = normalize(cues.map((c) => String(c?.text ?? '')).join(' '));
  const cueTexts = cues.map((c) => normalize(c?.text));
  /** Similarity over sliding windows also matches a sentence split across several caption cues. */
  const windowSimilar = (/** @type {string} */ norm, /** @type {string} */ all) => {
    const len = norm.length;
    if (!len || all.length < Math.floor(len * 0.6)) return false;
    const step = Math.max(1, Math.floor(len / 4));
    for (let at = 0; at + Math.floor(len * 0.6) <= all.length; at += step) {
      if (similarity(norm, all.slice(at, at + len)) >= 0.8) return true;
    }
    return false;
  };
  /** @type {Array<{ text: string, reason: string }>} */
  const missingSentences = [];
  if (checked.independent) {
    for (const s of sentences) {
      const norm = normalize(s);
      const chunk = norm.slice(0, Math.min(8, norm.length));
      /* Similarity avoids reporting a flagged spelling/amount difference or a multi-cue line as missing. */
      const covered = joined.includes(norm) || (chunk.length >= 6 && joined.includes(chunk))
        || cueTexts.some((ct) => similarity(norm, ct) >= 0.75) || windowSimilar(norm, joined);
      if (!covered) missingSentences.push({ text: s, reason: '独立原稿里的句子未在字幕中出现，回听确认是否漏句' });
    }
  }
  return {
    ...checked,
    missingSentences,
    sentenceCount: sentences.length,
    pending: checked.pending + missingSentences.length,
    provenance: checked.independent ? checked.referenceSource : 'no-independent-script',
  };
}

/** Decode UTF-8 (with or without BOM) or GBK text from a real project file. */
/** @param {Buffer | Uint8Array} buf */
function decodeText(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('\uFFFD')) return { text: utf8.replace(/^\uFEFF/, ''), encoding: 'utf-8' };
  try { return { text: new TextDecoder('gbk').decode(buf).replace(/^\uFEFF/, ''), encoding: 'gbk' }; }
  catch { return { text: utf8.replace(/^\uFEFF/, ''), encoding: 'utf-8' }; }
}

/** List caption/script files inside a project (never `.bobbyfilm/` or backup folders). */
/** @param {string} root @param {number} [depth] */
export async function findCaptionFiles(root, depth = 3) {
  /** @type {string[]} */
  const out = [];
  const skip = new Set(['.bobbyfilm', 'host-autocut-backup', 'node_modules', '.git']);
  /** @param {string} dir @param {number} level */
  const walk = async (dir, level) => {
    if (level > depth) return;
    /** @type {any[]} */
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (skip.has(e.name)) continue;
      const rel = relative(root, join(dir, e.name)).split(/[\\/]+/).join('/');
      if (e.isDirectory()) await walk(join(dir, e.name), level + 1);
      else if (e.isFile() && /\.(?:vtt|srt|txt)$/i.test(e.name)) out.push(rel);
    }
  };
  await walk(root, 0);
  return out;
}

/**
 * Proofread real project captions against an independent script, never comparing a caption file with itself.
 * Reads VTT/SRT (UTF-8 or GBK) and an optional independent TXT file; never rewrites the caption file.
 * @param {string} root @param {any} [input]
 */
export async function proofreadCaptionsFromFiles(root, input = {}) {
  const available = await findCaptionFiles(root);
  const captionCandidates = available.filter((f) => /\.(?:vtt|srt)$/i.test(f));
  let captionPath = String(input?.captionPath ?? '').trim();
  if (!captionPath) {
    captionPath = captionCandidates.find((f) => /\.vtt$/i.test(f)) ?? captionCandidates[0] ?? '';
  }
  if (!captionPath) return { ok: false, reason: 'NO_CAPTION_FILE', available };
  let captionBuf;
  try { captionBuf = await readFile(readPath(root, captionPath)); }
  catch (e) { return { ok: false, reason: `CAPTION_READ_FAILED: ${/** @type {any} */ (e)?.message ?? e}`, captionPath, available }; }
  const captionDecoded = decodeText(captionBuf);
  const cues = parseCaptionCues(captionDecoded.text);
  if (!cues.length) return { ok: false, reason: 'NO_CAPTION_CUES', captionPath, captionEncoding: captionDecoded.encoding, available };

  let txt = String(input?.txt ?? '');
  let txtPath = String(input?.txtPath ?? '').trim();
  let textEncoding = null;
  let referenceSource = txt.trim() ? 'user-txt' : 'none';
  if (txtPath) {
    try {
      const decoded = decodeText(await readFile(readPath(root, txtPath)));
      txt = decoded.text;
      textEncoding = decoded.encoding;
      referenceSource = `user-txt:${txtPath}`;
    } catch (e) {
      return { ok: false, reason: `SCRIPT_READ_FAILED: ${/** @type {any} */ (e)?.message ?? e}`, txtPath, captionPath, available };
    }
  }
  const norm = (/** @type {string} */ s) => String(s ?? '').replace(/[\s，,。.!！?？；;：:、"'“”‘’（）()【】\[\]<>\uFEFF]/g, '');
  const selfComparison = Boolean(txt.trim() && (
    (txtPath && resolve(readPath(root, txtPath)) === resolve(readPath(root, captionPath)))
    || norm(txt) === norm(cues.map((c) => c.text).join(' '))
  ));
  const independent = input?.independent === false ? false : Boolean(txt.trim()) && !selfComparison;
  const plan = planCaptionProofread({
    cues,
    txt: independent ? txt : '',
    glossary: input?.glossary,
    crossTerms: input?.crossTerms,
    independent,
  });
  return {
    ...plan,
    referenceSource: independent ? referenceSource : 'no-independent-script',
    provenance: independent ? referenceSource : 'no-independent-script',
    selfComparisonRejected: selfComparison,
    captionPath,
    captionEncoding: captionDecoded.encoding,
    textPath: txtPath || null,
    textEncoding,
    scriptText: independent ? txt : '',
    availableFiles: available,
    originalCaptionFileUntouched: true,
    reviewedAt: new Date().toISOString(),
  };
}

/**
 * Conservative picture parameters derived from measured reference/target values. Beauty is capped so skin
 * texture, hardware and fingers are never smoothed away; the opening question keeps the host on screen.
 * @param {{ skin?: any, bag?: any, exposure?: number, target?: any }} reference @param {any} [opts]
 */
/** @param {any} reference @param {any} [opts] */
export function planHostLook(reference, opts = {}) {
  const ref = isRecord(reference) ? reference : {};
  const target = isRecord(ref.target) ? ref.target : {};
  const delta = (/** @type {string} */ k, fallback = 0) => num(target[k]) - num(ref[k]) || fallback;
  const exposure = clamp(num(target.exposure) - num(ref.exposure), -0.8, 0.8);
  const l = num(ref.skin?.l) ? num(target.skin?.l) - num(ref.skin?.l) : delta('l');
  const a = num(ref.skin?.a) ? num(target.skin?.a) - num(ref.skin?.a) : delta('a');
  /** @type {Record<string, any>} */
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
  const ducking = planDuckingKeys(/** @type {any} */ (spans), { duration: num(input?.duration) || undefined });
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
/** Accept either the direct stage payload or a named/wrapped body on the single-stage route. */
/** @param {any} stage @param {any} input */
export function stageInput(stage, input) {
  if (stage === 'group' || stage === 'rough-cut') {
    if (Array.isArray(input)) return input;
    const keys = stage === 'group'
      ? ['items', 'group', 'records', 'assets', 'clips', 'videos']
      : ['suggestions', 'rough-cut', 'points', 'flags', 'items'];
    for (const k of keys) if (Array.isArray(input?.[k])) return input[k];
    return [];
  }
  for (const k of [stage, 'input', 'data']) if (isRecord(input?.[k])) return input[k];
  return input ?? {};
}

/** Merge overlapping removal spans (milliseconds). */
/** @param {any} spans */
export function mergeSpans(spans) {
  const sorted = (Array.isArray(spans) ? spans : [])
    .map((s) => [Math.max(0, num(Array.isArray(s) ? s[0] : s?.startMs)),
      Math.max(0, num(Array.isArray(s) ? s[1] : s?.endMs))])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  /** @type {number[][]} */
  const out = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Film time after removing every accepted span before `ms`.
 * Every span is compared against the ORIGINAL source time `ms` and its deleted length is accumulated;
 * comparing a progressively shifted time against original spans drops later cuts. */
/** @param {number} ms @param {any} spans */
export function mapFilmTime(ms, spans) {
  const t = num(ms);
  if (!Number.isFinite(t)) return t;
  let removed = 0;
  for (const [a, b] of mergeSpans(spans)) {
    if (t <= a) break;
    if (t >= b) { removed += b - a; continue; }
    return r3(a - removed);
  }
  return r3(t - removed);
}

/** Kept intervals of `[startMs, endMs]` once the accepted removal spans are cut out. */
/** @param {number} startMs @param {number} endMs @param {any} spans */
export function subtractSpans(startMs, endMs, spans) {
  /** @type {number[][]} */
  const kept = [];
  let at = startMs;
  for (const [a, b] of mergeSpans(spans)) {
    if (b <= at) continue;
    if (a >= endMs) break;
    if (a > at) kept.push([at, Math.min(a, endMs)]);
    at = Math.max(at, b);
    if (at >= endMs) break;
  }
  if (at < endMs) kept.push([at, endMs]);
  return kept;
}

/** Accepted removal spans from the saved rough-cut points and their decisions. */
/** @param {any} doc @param {any} [decisions] */
export function acceptedSpans(doc, decisions = {}) {
  const rc = doc?.result?.['rough-cut'] ?? (doc?.stage === 'rough-cut' ? doc?.result : null);
  const points = rc?.points ?? [];
  return mergeSpans((/** @type {any[]} */ (points)).filter((p) => p?.action === 'remove' && decisions[String(p.id)] === 'accept')
    .map((p) => ({ startMs: p.startMs, endMs: p.endMs })));
}

const vttStamp = (/** @type {number} */ ms) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000), m = Math.floor(t / 60_000) % 60, s = Math.floor(t / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(t % 1000).padStart(3, '0')}`;
};
const parseStamp = (/** @type {any} */ h, /** @type {any} */ m, /** @type {any} */ s, /** @type {any} */ ms) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);
const attr = (/** @type {string} */ tag, /** @type {string} */ name) => new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1] ?? '';
/** @param {string} s */
const hashText = (s) => createHash('sha256').update(s).digest('hex');

/** Clips and caption tracks referenced by the project film, in canonical order. @param {string} film */
export function filmAssets(film) {
  const out = new Set();
  for (const [tag] of String(film || '').matchAll(/<(?:video|audio|track|source)\b[^>]*>/gi)) {
    const src = attr(tag, 'src').split('#')[0].trim();
    if (src) out.add(src.replace(/\\/g, '/'));
  }
  return [...out].sort();
}

/** Bind an analysis plan to the film's clips/tracks and the rough-cut point geometry.
 * Film content, referenced assets and point ids/files/timecodes/actions all take part in the fingerprint.
 * @param {string} film @param {any[]} points @param {{ generation: string, hashes: Record<string, string | null> }} [binding] */
export function planIdentity(film, points, binding) {
  const geometry = (Array.isArray(points) ? points : []).map((p) => [
    String(p?.id ?? ''), String(p?.file ?? p?.source ?? ''),
    num(p?.startMs), num(p?.endMs), String(p?.action ?? ''),
  ]);
  return hashText(JSON.stringify({ film: hashText(String(film || '')), assets: filmAssets(film), points: geometry, binding }));
}

/** @param {string} root @param {string} planId */
export const roughCutBackupDir = (root, planId) => join(root, 'host-autocut-backup', 'plans', String(planId || 'legacy'));

/** @param {any} doc @returns {any[]} */
export function roughCutPoints(doc) {
  const rc = doc?.result?.['rough-cut'] ?? (doc?.stage === 'rough-cut' ? doc?.result : null);
  return Array.isArray(rc?.points) ? rc.points : [];
}

/** Digest the actual file even if a replacement has the same path, size and mtime.
 * Stream large clips, and reject a replacement during the read.
 * @param {string} root @param {string} src */
async function sourceDigest(root, src) {
  const file = readPath(root, src);
  const start = await stat(file, { bigint: true });
  if (!start.isFile()) throw new HttpError(409, 'STALE_ASSET');
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(bytes);
  const end = await stat(file, { bigint: true });
  if (start.ino !== end.ino || start.size !== end.size || start.ctimeNs !== end.ctimeNs || start.mtimeNs !== end.mtimeNs)
    throw new HttpError(409, 'STALE_ASSET');
  return hash.digest('hex');
}

/** @param {string} film */
function captionSources(film) {
  const sources = new Set();
  for (const [tag] of film.matchAll(/<track\b[^>]*>/gi)) {
    const src = attr(tag, 'src').replace(/\\/g, '/');
    const kind = attr(tag, 'kind').toLowerCase();
    if (src && (!kind || kind === 'captions' || kind === 'subtitles')) sources.add(src);
  }
  return [...sources];
}

/** Do not flatten two different subdirectories into the same backup name.
 * @param {string} dir @param {string} src */
const captionBackup = (dir, src) => join(dir, /^[^\\/]+\.vtt$/i.test(src) ? src : hashText(src));

/** Only a new rough-cut analysis creates a plan. Other stages never rebind old points to a new film.
 * @param {string} root @param {any[]} points */
async function beginPlan(root, points) {
  const film = await readFile(join(root, FILM_FILE), 'utf8').catch(() => '');
  const assets = filmAssets(film);
  const videos = new Set(Array.from(film.matchAll(/<video\b[^>]*>/gi), ([tag]) => attr(tag, 'src').split('#')[0].replace(/\\/g, '/')));
  const pointIds = points.map(p => String(p.id));
  const captions = captionSources(film);
  /** @type {Record<string, string | null>} */
  const hashes = Object.create(null);
  if (points.length) for (const src of assets) hashes[src] = await sourceDigest(root, src).catch(() => null);
  const generation = randomUUID();
  const planId = planIdentity(film, points, { generation, hashes });
  const backupDir = roughCutBackupDir(root, planId);
  const allowDecisions = points.length > 0 && pointIds.length === new Set(pointIds).size
    && assets.every(src => hashes[src]) && captions.every(src => hashes[src])
    && points.every(p => !p.file || videos.has(String(p.file).replace(/\\/g, '/')));
  if (allowDecisions) {
    await mkdir(backupDir, { recursive: true });
    await writeAtomic(join(backupDir, FILM_FILE), film);
    for (const src of captions) await copyFile(readPath(root, src), captionBackup(backupDir, src));
  }
  return { planId, generation, filmHash: hashText(film), assets, hashes, pointIds, backupDir, allowDecisions };
}

/** Validate original and current revisions before any apply, restore, undo or pending decision.
 * @param {string} root @param {any} doc @param {unknown} planId */
async function activePlan(root, doc, planId) {
  const b = doc.baseline;
  if (!b?.allowDecisions || !b.generation || !isRecord(b.hashes) || typeof planId !== 'string'
      || !/^[a-f0-9]{64}$/.test(planId) || planId !== b.planId) throw new HttpError(409, 'STALE_PLAN');
  const backupDir = roughCutBackupDir(root, planId);
  const original = await readFile(join(backupDir, FILM_FILE), 'utf8').catch(() => null);
  if (original === null || hashText(original) !== b.filmHash) throw new HttpError(409, 'STALE_BACKUP');
  if (planIdentity(original, roughCutPoints(doc), { generation: b.generation, hashes: b.hashes }) !== planId)
    throw new HttpError(409, 'STALE_PLAN');
  const expected = doc.appliedHashes ?? b.hashes;
  for (const src of filmAssets(original)) {
    const hash = await sourceDigest(root, src).catch(() => null);
    if (!hash || hash !== expected[src]) throw new HttpError(409, 'STALE_ASSET');
  }
  /** @type {Map<string, string>} */
  const captions = new Map();
  for (const src of captionSources(original)) {
    const vtt = await readFile(captionBackup(backupDir, src), 'utf8').catch(() => null);
    if (vtt === null || hashText(vtt) !== b.hashes[src]) throw new HttpError(409, 'STALE_BACKUP');
    captions.set(src, vtt);
  }
  const current = await readFile(join(root, FILM_FILE), 'utf8').catch(() => '');
  if (hashText(current) !== (doc.appliedFilmHash ?? b.filmHash)) throw new HttpError(409, 'STALE_FILM');
  return { backupDir, original, current, captions };
}

/** The rewriter below only supports explicit film-time clips. Reject unsupported markup,
 * cuts in gaps and points outside their named source before changing either film or captions.
 * @param {string} film @param {any} doc @param {Record<string,string>} decisions */
function checkCutTargets(film, doc, decisions) {
  if (/<(?:section|track|video|audio)\b[^>]*\s(?:locked(?=[\s=>])|data-locked\s*=\s*["'](?:true|1)["'])/i.test(film))
    throw new HttpError(409, 'LOCKED_TRACK');
  const clips = [];
  for (const [tag] of film.matchAll(/<video\b[^>]*>/gi)) {
    const src = attr(tag, 'src');
    const span = /^([^#]+)#t=([\d.]+),([\d.]+)$/.exec(src);
    const at = Number(attr(tag, 'at') || '0') * 1000;
    const speed = Number(attr(tag, 'speed') || '1');
    if (!span || !Number.isFinite(at) || at < 0 || !Number.isFinite(speed) || !(speed > 0)
        || !(Number(span[3]) > Number(span[2])) || /\s(?:at|speed|src|id)\s*=\s*[^"]/i.test(tag))
      throw new HttpError(409, 'UNSUPPORTED_CLIP_TIMING');
    const end = r3(at + (Number(span[3]) - Number(span[2])) * 1000 / speed);
    clips.push({ file: span[1].replace(/\\/g, '/'), at: r3(at), end, sourceTime: at === 0 && Number(span[2]) === 0 && speed === 1 });
  }
  if (!clips.length || clips.length !== [...film.matchAll(/<video\b[^>]*>\s*<\/video>/gi)].length
      || [...film.matchAll(/<track\b[^>]*>/gi)].some(([tag]) => !attr(tag, 'src')))
    throw new HttpError(409, 'UNSUPPORTED_ROUGH_CUT');
  const detected = doc.result?.['rough-cut']?.detectedFromMedia;
  for (const point of roughCutPoints(doc)) {
    if (point.action !== 'remove' || decisions[point.id] !== 'accept') continue;
    const src = String(point.file ?? '').replace(/\\/g, '/');
    const targets = clips.filter(c => c.at < point.endMs && c.end > point.startMs);
    if (targets.some(c => (src && c.file !== src) || (detected && !c.sourceTime))
        || !mergeSpans(targets.map(c => [c.at, c.end])).some(([a, b]) => a <= point.startMs && b >= point.endMs))
      throw new HttpError(409, 'CUT_OUTSIDE_SOURCE');
  }
}

/** Rebuild only from a checked plan. Never fall back to a legacy or unbound backup.
 * @param {string} root @param {any} doc @param {Record<string, string>} decisions
 * @param {Awaited<ReturnType<typeof activePlan>>} plan */
async function applyRoughCutToFilm(root, doc, decisions, plan) {
  const spans = acceptedSpans(doc, decisions);
  const { backupDir, original, current, captions } = plan;
  const hashes = { ...doc.baseline.hashes };
  let text = original;
  if (spans.length) checkCutTargets(original, doc, decisions);
  if (spans.length) text = text.replace(/<video\b[^>]*>\s*<\/video>/gi, (whole) => {
    const tag = whole.slice(0, whole.indexOf('>') + 1);
    const src = attr(tag, 'src');
    const t = /#t=([\d.]+),([\d.]+)/.exec(src);
    if (!t) return whole;
    const from = Number(t[1]), to = Number(t[2]);
    const atMs = (Number(attr(tag, 'at')) || 0) * 1000;
    const speed = Number(attr(tag, 'speed')) || 1;
    if (!(to > from) || !(speed > 0)) return whole;
    const startMs = atMs, endMs = atMs + ((to - from) / speed) * 1000;
    const kept = subtractSpans(startMs, endMs, spans);
    return kept.map(([s, e], i) => {
      const newAt = mapFilmTime(s, spans) / 1000;
      const newFrom = from + ((s - startMs) / 1000) * speed;
      const newTo = from + ((e - startMs) / 1000) * speed;
      let next = tag.replace(/#t=[\d.]+,[\d.]+/, `#t=${r3(newFrom)},${r3(newTo)}`);
      if (/\bat="/i.test(next)) next = next.replace(/\bat="[^"]*"/i, `at="${r3(newAt)}"`);
      else next = next.replace(/^<video\b/i, `<video at="${r3(newAt)}"`);
      if (kept.length > 1) next = next.replace(/\bid="([^"]*)"/i, (_, id) => `id="${id}-cut${i + 1}"`);
      return `${next}</video>`;
    }).join('');
  });
  const filmChanged = text !== current;
  let cuesShifted = 0;
  /** @type {Map<string, string>} */
  const writes = new Map();
  for (const [src, vtt] of captions) {
    const shifted = !spans.length ? vtt : vtt
      .replace(/(\d{2,}):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{2,}):(\d{2}):(\d{2})[.,](\d{3})/g,
        (_, ah, am, as, ams, bh, bm, bs, bms) => {
          cuesShifted += 1;
          const a = mapFilmTime(parseStamp(ah, am, as, ams), spans);
          const b = Math.max(a, mapFilmTime(parseStamp(bh, bm, bs, bms), spans));
          return `${vttStamp(a)} --> ${vttStamp(b)}`;
        })
      .replace(/<(\d{2,}):(\d{2}):(\d{2})[.,](\d{3})>/g,
        (_, h, m, s, ms) => `<${vttStamp(mapFilmTime(parseStamp(h, m, s, ms), spans))}>`);
    hashes[src] = hashText(shifted);
    if (hashes[src] !== (doc.appliedHashes ?? doc.baseline.hashes)[src]) writes.set(inside(root, src), shifted);
  }
  if (filmChanged) await writeAtomic(join(root, FILM_FILE), text);
  for (const [file, value] of writes) await writeAtomic(file, value);
  return {
    applied: true, spans, filmChanged, cuesShifted, backupDir, hashes, filmHash: hashText(text),
    removedMs: Math.round(spans.reduce((n, [a, b]) => n + (b - a), 0)),
  };
}

/** @type {Set<string>} */
const writingPlans = new Set();

/**
 * Run one stage or all seven, persisting the result in `host-autocut.json` so it survives project reopen while
 * every suggestion remains editable. Decisions on rough-cut points can be accepted, restored or undone.
 * @param {any} req @param {any} res @param {string} root @param {string} rest
 * @param {{ queueExport?: () => Promise<string | null> }} [hooks]
 */
export async function hostAutocutRoute(req, res, root, rest, hooks = {}) {
  if (rest !== 'host-autocut' && !rest.startsWith('host-autocut/')) return false;
  if (req.method !== 'POST') return handleAutocut(req, res, root, rest, hooks);
  const key = resolve(root);
  if (writingPlans.has(key)) throw new HttpError(409, 'PLAN_BUSY');
  writingPlans.add(key);
  try { return await handleAutocut(req, res, root, rest, hooks); }
  finally { writingPlans.delete(key); }
}

/** @param {any} req @param {any} res @param {string} root @param {string} rest
 * @param {{ queueExport?: () => Promise<string | null> }} hooks */
async function handleAutocut(req, res, root, rest, hooks) {
  const parts = rest.split('/').filter(Boolean);
  if (parts.length === 1) {
    if (req.method === 'GET') return jsonThenTrue(res, 200, await readHostAutocut(root));
    if (req.method === 'POST') {
      const body = await readJson(req);
      if (!isRecord(body)) throw new HttpError(400, 'a JSON body');
      if (body.decisions !== undefined) throw new HttpError(409, 'USE_DECISION_ROUTE');
      const stage = String(body.stage ?? '');
      const input = body.input !== undefined ? body.input : body;
      /** @type {any} */
      let result;
      if (stage === 'all') {
        const source = isRecord(input) ? input : {};
        result = {};
        for (const [name, fn] of Object.entries(STAGES)) {
          result[name] = fn(Object.prototype.hasOwnProperty.call(source, name) ? stageInput(name, source[name]) : stageInput(name, source));
        }
      } else if (stage === 'rough-cut') {
        const payload = stageInput('rough-cut', input);
        const raw = !Array.isArray(input) && isRecord(input) ? input : {};
        const suggestions = Array.isArray(payload) ? payload : (Array.isArray(payload?.suggestions) ? payload.suggestions : null);
        /** @type {any[]} */
        let detected = [];
        const source = (Array.isArray(payload) ? raw.file : (payload?.file ?? payload?.source ?? payload?.media)) ?? raw.file ?? null;
        if (!suggestions?.length && typeof source === 'string' && source.trim()) {
          const found = detectRoughCutsFromMedia(readPath(root, source));
          if (!found.ok) throw new HttpError(422, found.reason ?? "rough cut detection failed");
          detected = found.suggestions.map(p => ({ ...p, file: source }));
        }
        result = planRoughCut(suggestions?.length ? suggestions : detected, !Array.isArray(payload) && isRecord(payload) ? payload : {});
        if (detected.length) result.detectedFromMedia = {
          file: source, suggestions: detected, project: basename(resolve(root)),
          versionHash: await sourceDigest(root, source), timeline: 'seconds_on_input', allowAutoCut: false,
        };
      } else if (stage === 'review-suggestions') {
        const payload = stageInput(stage, input);
        const file = String(payload?.file ?? payload?.media ?? payload?.source ?? '').trim();
        if (!file) throw new HttpError(422, 'NEED_FILE');
        const abs = readPath(root, file);
        const picked = await reviewTranscript(root, abs, payload);
        const captionPath = String(payload?.captionPath ?? '').trim() ? readPath(root, String(payload.captionPath)) : null;
        result = await reviewOffThread(abs, {
            project: String(payload?.project ?? '') || basename(resolve(root)),
            sha256: String(payload?.sha256 ?? '').trim() || undefined,
            transcript: picked.path, captionPath: captionPath ?? undefined,
            motion: payload?.motion !== false, audio: payload?.audio !== false,
        });
        if (!result.ok) throw new HttpError(422, result.reason);
        if (picked.limit) result.limits.push(picked.limit);
        result.project = String(payload?.project ?? '') || basename(resolve(root));
        result.inputFile = file;
        result.versionHash = result.sha256;
        result.singleItemPreview = { supported: true, allowAutoCut: false, decisions: ['accept', 'restore', 'undo'] };
      } else if (stage === 'cue-layout') {
        const payload = stageInput(stage, input);
        let cues = Array.isArray(payload?.cues) ? payload.cues : [];
        const captionPath = String(payload?.captionPath ?? '').trim();
        if (!cues.length && captionPath) {
          const decoded = decodeText(await readFile(readPath(root, captionPath)));
          cues = parseCaptionCues(decoded.text);
        }
        result = { ok: true, captionPath: captionPath || null, cueCount: cues.length,
          proposals: proposeCueLayout(cues), allowAutoCut: false, originalCaptionFileUntouched: true };
      } else if (stage === 'caption-proofread') {
        const proof = await proofreadCaptionsFromFiles(root, stageInput(stage, input));
        if (!proof.ok) throw new HttpError(422, proof.reason ?? "caption proofread failed");
        result = proof;
      } else if (stage === 'analysis-cut') {
        const payload = stageInput(stage, input);
        const file = String(payload?.file ?? payload?.source ?? '').trim();
        const mode = String(payload?.mode ?? 'scenes');
        const manual = Array.isArray(payload?.cuts) ? payload.cuts.map(num).filter(Number.isFinite) : null;
        /** @type {any} */
        let detected = null;
        if (payload.undo !== true && !manual?.length) {
          if (!file) throw new HttpError(422, 'NEED_FILE_OR_CUTS');
          const abs = readPath(root, file);
          detected = mode === 'beats'
            ? detectBeats(abs, { minGap: num(payload?.minGap) || undefined })
            : detectScenes(abs, { threshold: num(payload?.threshold) || undefined, flashGap: num(payload?.flashGap) || undefined });
          if (!detected.ok) throw new HttpError(422, detected.reason);
        }
        const cuts = manual?.length ? manual
          : (detected ? (mode === 'beats' ? detected.beats : (detected.cuts ?? []).map((/** @type {any} */ c) => c.t)) : []);
        if (payload.undo === true) result = await undoFilmSplit(root);
        else if (payload.apply === true) result = await applyFilmSplit(root, cuts, { src: payload.src });
        else {
          const filmText = await readFile(join(root, FILM_FILE), 'utf8').catch(() => '');
          result = await planFilmSplit(filmText, cuts, { src: payload.src });
        }
        result.detected = detected ? { mode, cuts, note: detected.note, flashes: detected.flashes } : null;
        result.manualAdjusted = Boolean(manual?.length);
      } else if (stage === 'mask-track') {
        const payload = stageInput(stage, input);
        const file = String(payload?.file ?? payload?.source ?? '').trim();
        if (!file) throw new HttpError(422, 'NEED_FILE');
        const tracked = trackMask(readPath(root, file), payload);
        if (!tracked.ok) throw new HttpError(422, /** @type {{ reason?: string }} */ (tracked).reason ?? 'mask tracking failed');
        result = tracked;
      } else if (stage === 'picture-measure' || stage === 'audio-measure' || stage === 'delivery-scan') {
        const payload = stageInput(stage, input);
        const file = String(payload?.file ?? payload?.source ?? '').trim();
        if (!file) throw new HttpError(422, 'NEED_FILE');
        const abs = readPath(root, file);
        if (stage === 'picture-measure') {
          const measured = measurePicture(abs, payload);
          if (!measured.ok) throw new HttpError(422, measured.reason ?? "picture measurement failed");
          const avg = /** @type {NonNullable<typeof measured.mean>} */ (measured.mean);
          const look = planHostLook({
            exposure: avg.luma, saturation: avg.sat,
            skin: { l: avg.centerR - avg.centerB, a: avg.centerR - avg.centerG },
            target: { exposure: 0.5, saturation: 0.35, skin: { l: 0, a: 0 } },
          }, payload);
          result = { ...measured, lookSuggestion: look, writtenToFilm: false };
        } else if (stage === 'audio-measure') {
          const measured = measureAudio(abs, payload);
          if (!measured.ok) throw new HttpError(422, measured.reason ?? "audio measurement failed");
          const audio = planHostAudio({ spans: measured.speechSpans, duration: measured.duration }, payload);
          result = { ...measured, audioSuggestion: audio, writtenToFilm: false };
        } else {
          const picture = payload.skipPicture ? null : measurePicture(abs, payload);
          const audio = payload.skipAudio ? null : measureAudio(abs, payload);
          if (picture && !picture.ok) throw new HttpError(422, picture.reason ?? "picture measurement failed");
          if (audio && !audio.ok) throw new HttpError(422, audio.reason ?? "audio measurement failed");
          let cues = Array.isArray(payload.cues) ? payload.cues : [];
          const captionPath = String(payload.captionPath ?? '').trim();
          if (!cues.length && captionPath) {
            cues = parseCaptionCues(decodeText(await readFile(readPath(root, captionPath))).text);
          }
          result = scanDelivery({ picture, audio, cues, file, unrunChecks: payload.unrunChecks });
        }
      } else if (Object.prototype.hasOwnProperty.call(STAGES, stage)) {
        result = /** @type {any} */ (STAGES[/** @type {keyof typeof STAGES} */ (stage)])(stageInput(stage, input));
      } else throw new HttpError(422, `unknown stage: ${stage}`);
      let planId;
      if (body.save !== false) {
        const prev = await readHostAutocut(root);
        const prevDoc = prev.ok && isRecord(prev.doc) ? prev.doc : null;
        const prevResult = isRecord(prevDoc?.result)
          ? prevDoc.result
          : (prevDoc?.stage && isRecord(prevDoc?.result) ? { [prevDoc.stage]: prevDoc.result } : {});
        const mergedResult = stage === 'all' ? result : { ...prevResult, [stage]: result };
        const fresh = stage === 'rough-cut' || stage === 'all';
        const baseline = fresh ? await beginPlan(root, roughCutPoints({ result: mergedResult })) : prevDoc?.baseline;
        planId = fresh ? baseline?.planId : undefined;
        const doc = {
          version: 1, savedAt: new Date().toISOString(), stage, result: mergedResult, baseline,
          decisions: fresh ? {} : (prevDoc?.decisions ?? {}),
          applied: fresh ? null : (prevDoc?.applied ?? null),
          appliedFilmHash: fresh ? null : (prevDoc?.appliedFilmHash ?? null),
          appliedHashes: fresh ? null : (prevDoc?.appliedHashes ?? null),
        };
        await mkdir(dirname(hostPath(root)), { recursive: true });
        await writeAtomic(hostPath(root), `${JSON.stringify(doc, null, 2)}\n`);
      }
      return jsonThenTrue(res, 200, { ok: true, stage, result, planId });
    }
  }
  if (parts[1] === 'decision' && parts.length === 2 && req.method === 'POST') {
    const body = await readJson(req);
    const saved = await readHostAutocut(root);
    if (!saved.ok || !saved.doc) throw new HttpError(422, 'NO_HOST_AUTOCUT');
    const { planId } = body ?? {};
    const plan = await activePlan(root, saved.doc, planId);
    const pointId = String(body?.pointId ?? '');
    const decision = String(body?.decision ?? '');
    if (!pointId || !['accept', 'restore', 'undo'].includes(decision)) throw new HttpError(400, 'pointId and decision');
    const points = roughCutPoints(saved.doc);
    if (!points.some((/** @type {any} */ p) => String(p.id) === pointId)) throw new HttpError(422, 'UNKNOWN_POINT');
    const decisions = { ...(isRecord(saved.doc.decisions) ? saved.doc.decisions : {}), [pointId]: decision };
    /** @type {any} */
    let applied = { applied: false, spans: [], filmChanged: false, cuesShifted: 0, removedMs: 0 };
    if (body.apply !== false) applied = await applyRoughCutToFilm(root, saved.doc, decisions, plan);
    let exportJobId = null, exportError = null;
    if (decision === 'accept' && applied.filmChanged && body.export !== false && hooks.queueExport) {
      try { exportJobId = await hooks.queueExport(); }
      catch (e) { exportError = String(/** @type {any} */ (e)?.message ?? e); }
    }
    const doc = {
      ...saved.doc, decisions, applied,
      appliedFilmHash: applied.filmHash ?? saved.doc.appliedFilmHash,
      appliedHashes: applied.hashes ?? saved.doc.appliedHashes,
      savedAt: new Date().toISOString(),
    };
    await writeAtomic(hostPath(root), `${JSON.stringify(doc, null, 2)}\n`);
    return jsonThenTrue(res, 200, { ok: true, pointId, decision, decisions, undoable: true,
      planId, applied, exportJobId, exportError });
  }
  return false;
}
