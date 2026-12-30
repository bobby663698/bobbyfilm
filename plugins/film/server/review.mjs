// @ts-check
/**
 * P06 成片审片：把一个已登记的导出输出逐帧看过，按画面、声音、字幕、内容给出结构化问题。
 *
 * 约定（任务书 2.5 / A04 / A06）：
 * - 每个 finding 绑定输出内容摘要 outputHash 与规则版本 ruleVersion；
 * - 一条设计选择只对同一版本、同一区间有效；重导出后摘要变化，旧报告仍绑旧文件，只作对照；
 * - 检测成功不自动表示"看过/听过"：报告的 watched/listened/evaluated 从不因检测而置位，人工结论不继承。
 *
 * 检测器可注入（watch / silence / probe），默认走本机 ffmpeg，不需要网络或模型。
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

/** 检测的判定规则版本；改了阈值或类别就加一，旧报告不再复用。v3 双向比对否定、货币、数字、单位与型号。 */
export const RULE_VERSION = '3';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} sec */
const toMs = (sec) => Math.round((Number(sec) || 0) * 1000);

/** @param {string} file @returns {Promise<string>} 整个文件的内容 SHA-256（不是抽样） */
export async function outputHash(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/** 一条 finding 的稳定 ID：同一摘要、同一规则、同一区间、同一类别只想一次。 */
export function findingId(/** @type {any} */ hash, /** @type {any} */ rule, /** @type {any} */ kind, /** @type {any} */ fromMs, /** @type {any} */ toMs) {
  return createHash('sha256').update([hash, rule, kind, fromMs, toMs].join(':')).digest('hex').slice(0, 16);
}

const PICTURE = {
  flash: { severity: 'risk', space: 'film' },
  jump: { severity: 'risk', space: 'film' },
  still: { severity: 'info', space: 'film' },
  dark: { severity: 'risk', space: 'film' },
};

/**
 * 把 watch.mjs 的画面 findings 变成审片问题。watch 的 from/to 是秒，这里统一成毫秒。
 * @param {{ kind?: string, from?: number, to?: number, detail?: string }[]} seen
 * @param {{ hash: string, rule?: string, fps?: number }} ctx
 */
export function filmFindings(seen, { hash, rule = RULE_VERSION, fps = 30 }) {
  return (Array.isArray(seen) ? seen : []).map((f) => {
    const kind = Object.hasOwn(PICTURE, String(f.kind)) ? /** @type {keyof typeof PICTURE} */ (f.kind) : 'jump';
    const from = toMs(f.from), to = toMs(f.to);
    const meta = PICTURE[kind];
    return {
      findingId: findingId(hash, rule, kind, from, to),
      kind, severity: meta.severity, space: meta.space,
      rangeMs: [from, to],
      evidence: { detail: String(f.detail ?? ''), ms: from, fps },
      status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
    };
  });
}

/**
 * 把静音区间变成审片问题（声音风险提示，需要真人连续听音后才算听过）。
 * @param {{ from?: number, to?: number, detail?: string }[]} silences
 * @param {{ hash: string, rule?: string }} ctx
 */
export function soundFindings(silences, { hash, rule = RULE_VERSION }) {
  return (Array.isArray(silences) ? silences : []).map((s) => {
    const from = toMs(s.from), to = toMs(s.to);
    return {
      findingId: findingId(hash, rule, 'silence', from, to),
      kind: 'silence', severity: 'risk', space: 'sound',
      rangeMs: [from, to],
      evidence: { detail: String(s.detail ?? `no sound for ${((to - from) / 1000).toFixed(1)}s`), ms: from },
      status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
    };
  });
}

/* ── bidirectional text comparison helpers (CUT18) ─────────────────────────────────────────────── */
const expandContractions = (/** @type {any} */ s) => String(s ?? '').toLowerCase()
  .replace(/\b(can|do|does|did|is|are|was|were|won|would|should|could)n't\b/gi, '$1 not');
const wordsOf = (/** @type {any} */ s) => /** @type {string[]} */ (expandContractions(s).match(/[\p{L}\p{N}]+(?:[.,]\d+)*/gu) ?? []);
const NEG_WORD = /^(no|not|never|none|nothing|neither|nor|without|cannot|hardly|barely|except)$/;
const NEG_ZH = /不|没|没有|别|未|无|从不|绝不|并非|无需|禁止/g;
const negationsOf = (/** @type {any} */ s) => [...wordsOf(s).filter((w) => NEG_WORD.test(w)), ...(String(s ?? '').match(NEG_ZH) ?? [])];
const QUALIFIER = /^(only|all|every|always|must|just|exactly|所有|全部|唯一|必须|只|仅|至多|至少)$/;
const NUMERIC = /^\d+(?:[.,]\d+)*$/;
const MODEL = /^(?=.*\d)(?=.*[a-z])[a-z0-9]+$/;
const UNIT = /^(cm|mm|km|m|kg|g|lb|lbs|oz|in|inch|ft|%|度|克|千克|米|厘米|毫米|英寸|磅|元)$/;
const CURRENCY_SYMBOL = /[$€£¥₹]/;
const CURRENCY_WORD = /^(usd|eur|gbp|cny|rmb|jpy|dollars?|euros?|pounds?|yuan|元|美元|欧元|英镑|人民币)$/;
const CURRENCY_TOKEN = /[$€£¥₹]|\b(?:usd|eur|gbp|cny|rmb|jpy|dollars?|euros?|pounds?|yuan|元|美元|欧元|英镑|人民币)\b/gi;
const MONEY_TOKEN = /([$€£¥₹])\s*(\d+(?:[.,]\d+)*)|(\d+(?:[.,]\d+)*)\s*(usd|eur|gbp|cny|rmb|jpy|dollars?|euros?|pounds?|yuan|元|美元|欧元|英镑|人民币)/gi;
const moneyOf = (/** @type {any} */ s) => [...String(s ?? '').matchAll(MONEY_TOKEN)].map((m) => `${(m[1] ?? m[4]).toLowerCase()}${m[2] ?? m[3]}`);
const currencyOf = (/** @type {any} */ s) => [...String(s ?? '').matchAll(CURRENCY_TOKEN)].map((m) => m[0].toLowerCase());
const unitsOf = (/** @type {any} */ s) => {
  const w = wordsOf(s), out = [];
  for (let i = 0; i + 1 < w.length; i += 1) if (NUMERIC.test(w[i]) && UNIT.test(w[i + 1])) out.push(`${w[i]} ${w[i + 1]}`);
  return out;
};
const countOf = (/** @type {any} */ arr) => { const m = new Map(); for (const x of arr) m.set(x, (m.get(x) ?? 0) + 1); return m; };
/** Multiset difference: how many of each item `want` has beyond `got`. */
const diffOf = (/** @type {any} */ want, /** @type {any} */ got) => {
  const w = countOf(want), g = countOf(got), out = [];
  for (const [k, n] of w) for (let i = n - (g.get(k) ?? 0); i > 0; i -= 1) out.push(k);
  return out;
};
const isSpecialWord = (/** @type {any} */ w) => NUMERIC.test(w) || MODEL.test(w) || UNIT.test(w) || QUALIFIER.test(w)
  || NEG_WORD.test(w) || CURRENCY_WORD.test(w) || CURRENCY_SYMBOL.test(w);

/**
 * 字幕维度（任务书 2.5）：对照已确认稿做纯本地检查，不引入 OCR / 在线服务。
 * 双向比对时间窗、词序与数量，保留否定结构、货币、单位、小数和型号的绑定，明确列出新增、删除、替换。
 * 脸/嘴/手势/商品遮挡和手机尺寸可读性无法从文件确定，一律留给人工，写"未检查"。
 *
 * @param {{ startMs?: number, endMs?: number, text?: string }[]} cues  成片字幕轨的 cue（毫秒、按时间排序）
 * @param {{ startMs?: number, endMs?: number, text?: string }[]} confirmed 已确认词稿的行
 * @param {{ hash: string, rule?: string, durationMs?: number }} ctx
 */
export function captionFindings(cues, confirmed, { hash, rule = RULE_VERSION, durationMs = 0 }) {
  const list = (Array.isArray(cues) ? cues : []).filter(isRecord)
    .map((c) => ({ start: Number(c.startMs) || 0, end: Number(c.endMs) || 0, text: String(c.text ?? '') }))
    .filter((c) => c.end > c.start)
    .sort((a, b) => a.start - b.start);
  const ref = (Array.isArray(confirmed) ? confirmed : []).filter(isRecord)
    .map((c) => ({ start: Number(c.startMs) || 0, end: Number(c.endMs) || 0, text: String(c.text ?? '') }))
    .filter((c) => c.text.trim());
  /** @type {any[]} */
  /** @type {any[]} */
  const out = [];
  const cap = (/** @type {any} */ kind, /** @type {any} */ from, /** @type {any} */ to, /** @type {any} */ detail, severity = 'risk') => out.push({
    findingId: findingId(hash, rule, kind, from, to), kind, severity, space: 'caption',
    rangeMs: [from, to],
    evidence: { detail, ms: from, checked: false, human: 'unreadable' },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });

  /* 时间窗越界与重叠：相邻 cue 的 end 超过下一个 start 即重叠；超出成片时长即越界。 */
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i];
    if (c.start < 0 || (durationMs > 0 && c.end > durationMs + 50)) {
      cap('caption-out-of-range', c.start, c.end, `字幕时间窗越界：${c.start}–${c.end}ms（成片 ${durationMs}ms）`);
    }
    if (i + 1 < list.length && c.end > list[i + 1].start + 50) {
      cap('caption-overlap', list[i + 1].start, c.end, `字幕重叠：本行到 ${c.end}ms，下一行从 ${list[i + 1].start}ms 开始`);
    }
  }

  /* 双向比对：按时间就近把成片 cue 对齐到已确认行，再比词序与数量，正向和反向都报新增、删除、替换。 */
  for (const row of ref) {
    const near = list.reduce((best, c) => {
      const gap = Math.abs(c.start - row.start);
      return gap < best.gap ? { c, gap } : best;
    }, /** @type {{ c: any, gap: number }} */ ({ c: null, gap: Infinity }));
    /* 找不到时间对齐的字幕（超过 1.5s）视为整行缺词。 */
    if (!near.c || near.gap > 1500) {
      cap('caption-missing', row.start, row.end, `已确认稿这一行在成片字幕里没有对应：${row.text.slice(0, 60)}`);
      continue;
    }
    const want = wordsOf(row.text), got = wordsOf(near.c.text);
    const from = near.c.start, to = near.c.end;

    const wantNeg = negationsOf(row.text), gotNeg = negationsOf(near.c.text);
    const negLost = diffOf(wantNeg, gotNeg), negAdded = diffOf(gotNeg, wantNeg);
    const qualLost = diffOf(want, got).filter((w) => QUALIFIER.test(w));
    const qualAdded = diffOf(got, want).filter((w) => QUALIFIER.test(w));
    const qualifierDetail = [];
    if ((wantNeg.length > 0 || gotNeg.length > 0) && (negLost.length || negAdded.length)) {
      const flip = (wantNeg.length > 0) !== (gotNeg.length > 0);
      qualifierDetail.push(`${flip ? '否定含义反转' : '否定词数量不一致'}：${[
        negLost.length ? `缺少 ${negLost.join('、')}` : '',
        negAdded.length ? `多出 ${negAdded.join('、')}` : '',
      ].filter(Boolean).join('，')}`);
    }
    if (qualLost.length) qualifierDetail.push(`限定词可能缺失：${qualLost.join('、')}`);
    if (qualAdded.length) qualifierDetail.push(`限定词多出：${qualAdded.join('、')}`);
    if (qualifierDetail.length) cap('caption-qualifier', from, to, `${qualifierDetail.join('；')}（对照已确认稿）`);

    const wantNum = want.filter((w) => NUMERIC.test(w)), gotNum = got.filter((w) => NUMERIC.test(w));
    const numLost = diffOf(wantNum, gotNum), numAdded = diffOf(gotNum, wantNum);
    const unitLost = diffOf(unitsOf(row.text), unitsOf(near.c.text)), unitAdded = diffOf(unitsOf(near.c.text), unitsOf(row.text));
    const modelLost = diffOf(want.filter((w) => MODEL.test(w)), got.filter((w) => MODEL.test(w)));
    const modelAdded = diffOf(got.filter((w) => MODEL.test(w)), want.filter((w) => MODEL.test(w)));
    const numberDetail = [
      numLost.length ? `数字缺失：${numLost.join('、')}` : '',
      numAdded.length ? `多出数字：${numAdded.join('、')}` : '',
      unitLost.length ? `单位缺失：${unitLost.join('、')}` : '',
      unitAdded.length ? `多出单位：${unitAdded.join('、')}` : '',
      modelLost.length ? `型号缺失：${modelLost.join('、')}` : '',
      modelAdded.length ? `多出型号：${modelAdded.join('、')}` : '',
    ].filter(Boolean);
    if (numberDetail.length) cap('caption-number', from, to, `数字/单位/型号与已确认稿不一致：${numberDetail.join('；')}`);

    const moneyLost = diffOf(moneyOf(row.text), moneyOf(near.c.text)), moneyAdded = diffOf(moneyOf(near.c.text), moneyOf(row.text));
    const currLost = diffOf(currencyOf(row.text), currencyOf(near.c.text)), currAdded = diffOf(currencyOf(near.c.text), currencyOf(row.text));
    const currencyDetail = [
      currLost.length ? `货币缺失：${currLost.join('、')}` : '',
      currAdded.length ? `多出货币：${currAdded.join('、')}` : '',
      moneyLost.length ? `价格缺失：${moneyLost.join('、')}` : '',
      moneyAdded.length ? `多出价格：${moneyAdded.join('、')}` : '',
    ].filter(Boolean);
    if (currencyDetail.length) cap('caption-currency', from, to, `货币与价格与已确认稿不一致：${currencyDetail.join('；')}`);

    const lostWords = diffOf(want, got).filter((w) => !isSpecialWord(w));
    const addedWords = diffOf(got, want).filter((w) => !isSpecialWord(w));
    if (lostWords.length) cap('caption-missing-word', from, to, `字幕疑似缺词：${lostWords.slice(0, 6).join('、')}`);
    if (addedWords.length) cap('caption-added-word', from, to, `字幕多出词：${addedWords.slice(0, 6).join('、')}`);
  }
  return out;
}

/**
 * 内容与交付维度（任务书 2.5）：逐段核对台词与证据来源。可确定性判定的：输出版本与工程版本不符、
 * 已确认稿的台词在成片字幕里找不到对应（按时间就近 + 文本比对）、同一素材被多处引用（重复主张风险）。
 * 是否好看、是否说服人、是否获准发布由相应人员确认，检测不置位。
 *
 * @param {{ text?: string, evidenceId?: string, startMs?: number }[]} confirmed 已确认稿（带来源素材标识）
 * @param {{ text?: string, startMs?: number }[]} cues 成片字幕
 * @param {{ hash: string, rule?: string, projectRev?: string | null, reportRev?: string | null }} ctx
 */
export function contentFindings(confirmed, cues, { hash, rule = RULE_VERSION, projectRev = null, reportRev = null }) {
  const rows = (Array.isArray(confirmed) ? confirmed : []).filter(isRecord);
  const list = (Array.isArray(cues) ? cues : []).filter(isRecord)
    .map((c) => ({ start: Number(c.startMs) || 0, text: String(c.text ?? '') }));
  /** @type {any[]} */
  /** @type {any[]} */
  const out = [];
  const add = (/** @type {any} */ kind, /** @type {any} */ from, /** @type {any} */ to, /** @type {any} */ detail) => out.push({
    findingId: findingId(hash, rule, kind, from, to), kind, severity: 'risk', space: 'content',
    rangeMs: [from, to], evidence: { detail, ms: from, checked: false, human: 'unconfirmed' },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });

  /* 交付版本：报告记录的工程版本与审核时工程的实际版本不同，只能作对照。 */
  if (projectRev && reportRev && projectRev !== reportRev) {
    add('content-version', 0, 0, `输出版本 ${String(reportRev).slice(0, 8)} 与当前工程 ${String(projectRev).slice(0, 8)} 不同`);
  }

  const norm = (/** @type {any} */ s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  /* 语义关键项必须双向一致：否定、货币、价格、数字、单位、型号；允许一句拆两条或两句合一，在相邻时间窗对齐。 */
  const sameClaim = (/** @type {any} */ want, /** @type {any} */ got) => {
    const w = wordsOf(want), g = wordsOf(got);
    if (!w.length || !g.length) return false;
    if (negationsOf(want).length !== negationsOf(got).length) return false;
    for (const [a, b] of [
      [moneyOf(want), moneyOf(got)], [currencyOf(want), currencyOf(got)],
      [w.filter((x) => NUMERIC.test(x)), g.filter((x) => NUMERIC.test(x))],
      [unitsOf(want), unitsOf(got)], [w.filter((x) => MODEL.test(x)), g.filter((x) => MODEL.test(x))],
    ]) if (diffOf(a, b).length || diffOf(b, a).length) return false;
    /* 普通删词仍由字幕维度报缺词，不在这里把整行判成语义相反；核心词保留过半即视为同一句。 */
    const core = w.filter((x) => x.length > 2 && !isSpecialWord(x));
    return core.length === 0 || core.filter((x) => g.includes(x)).length >= Math.ceil(core.length / 2);
  };
  /** @type {Map<string, any>} */
  const seen = new Map();
  for (const row of rows) {
    const from = Number(row.startMs) || 0;
    const text = String(row.text ?? '');
    if (!norm(text)) continue;
    const joined = list.filter((c) => Math.abs(c.start - from) <= 1500 && norm(c.text)).map((c) => c.text).join(' ');
    if (!sameClaim(text, joined)) {
      const id = String(row.evidenceId ?? '').trim();
      add('content-missing', from, from, `已确认稿这一行（${text.slice(0, 40)}${id ? ` · ${id}` : ''}）在成片字幕里没有语义一致的对应`);
    }
    const id = String(row.evidenceId ?? '').trim();
    if (id) seen.set(id, (seen.get(id) ?? 0) + 1);
  }
  for (const [id, count] of seen) {
    if (count > 1) add('content-repeated-claim', 0, 0, `来源 ${id} 被 ${count} 处引用，请核对是否为重复主张`);
  }
  return out;
}

/**
 * 一条报告。人工结论 always 从 false 开始：检测成功 != 看过/听过/评价过/获准发布。
 * output: 实际输出的帧率、时长与是否变帧率（CUT19：逐帧步进与末尾循环按这个文件，不用默认 30）。
 * @param {{ outputId: string, hash: string, projectRev?: string | null, findings: unknown[], rule?: string, at?: number,
 *          output?: { fps: number, durationMs: number, variable?: boolean } | null }} input
 */
export function makeReport({ outputId, hash, projectRev = null, findings, rule = RULE_VERSION, at = Date.now(), output = null }) {
  return {
    outputId, outputHash: hash, ruleVersion: rule, projectRev: projectRev ?? null,
    ...(output ? { output: { fps: Number(output.fps) > 0 ? Number(output.fps) : 30, durationMs: Math.max(0, Math.round(Number(output.durationMs) || 0)), variable: Boolean(output.variable) } } : {}),
    findings: Array.isArray(findings) ? findings : [],
    checks: { watched: false, listened: false, evaluated: false, published: false },
    createdAt: at,
  };
}

/** 报告是否仍描述当前文件：摘要或规则变了就只能作对照。 */
export function appliesTo(/** @type {any} */ report, /** @type {any} */ hash, rule = RULE_VERSION) {
  return isRecord(report)
    && report.outputHash === hash
    && (report.ruleVersion ?? RULE_VERSION) === rule;
}

/**
 * 标一条 finding 为设计选择 / 待改 / 已看 / 已听。只在同一版本、同一区间上改：
 * 报告必须仍描述它绑定的摘要与规则，finding 必须还在原区间，否则拒绝。
 * @returns {Record<string, unknown>} 新的报告（不改入参）
 */
export function markFinding(/** @type {any} */ report, /** @type {any} */ id, /** @type {{ status?: string, reviewer?: string | null, note?: string, at?: number }} */ { status, reviewer = null, note = '', at = Date.now() } = {}) {
  if (!isRecord(report) || !Array.isArray(report.findings)) throw Object.assign(new Error('no report'), { code: 'NO_REPORT' });
  if (!appliesTo(report, /** @type {any} */ (report.outputHash), /** @type {any} */ (report.ruleVersion))) throw Object.assign(new Error('the report is stale'), { code: 'STALE_REPORT' });
  const f = report.findings.find((x) => isRecord(x) && x.findingId === id);
  if (!f) throw Object.assign(new Error('no such finding'), { code: 'NO_FINDING' });
  if (!Array.isArray(f.rangeMs) || f.rangeMs.length !== 2) throw Object.assign(new Error('finding has no range'), { code: 'NO_RANGE' });
  if (!['design', 'to-fix', 'watched', 'listened'].includes(String(status))) throw Object.assign(new Error('bad status'), { code: 'BAD_STATUS' });
  const next = { .../** @type {Record<string, unknown>} */ (f), status, reviewer, note: String(note).slice(0, 500), reviewedAt: at };
  return { ...report, findings: report.findings.map((x) => (isRecord(x) && x.findingId === id ? next : x)) };
}

/**
 * 从工程读字幕轨（成片实际显示的字幕）与词稿（人工已确认的台词），供字幕/内容对照。
 * 两者都是本地文件、只读、只从工程内取；读不到就返回 null，让审核停在"未检查"而不是猜测。
 * @param {string} root 工程根目录
 * @param {{ readProject?: (root: string) => Promise<any>, readText?: (file: string) => Promise<string>, readVtt?: (text: string) => any }} [deps]
 */
export async function readTextInputs(root, deps = {}) {
  const {
    readProject = defaultReadProject, readText = defaultReadText,
    readVtt = defaultReadVtt,
  } = deps;
  const base = resolve(root);
  const inside = (/** @type {string} */ rel) => {
    const abs = resolve(base, rel);
    return abs === base || abs.startsWith(base + sep) ? abs : null;
  };

  /* 成片字幕：工程里可见的字幕轨 VTT（隐藏轨不烧进画面，跳过）。 */
  /** @type {{ startMs: number, endMs: number, text: string }[]} */
  const cues = [];
  const src = await readProject(root).catch(() => null);
  const tracks = Array.isArray(src?.value?.tracks) ? src.value.tracks : [];
  for (const track of tracks) {
    if (!isRecord(track) || track.hidden || !isRecord(track.captions)) continue;
    const rel = String(track.captions.src ?? '');
    const file = /\.vtt$/i.test(rel) ? inside(rel) : null;
    if (!file) continue;
    const text = await readText(file).catch(() => null);
    if (text == null) continue;
    const vtt = await readVtt(text);
    for (const c of Array.isArray(vtt?.cues) ? vtt.cues : []) {
      const start = toMs(c.start), end = toMs(c.end);
      const words = String(c.text ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (end > start && words) cues.push({ startMs: start, endMs: end, text: words });
    }
  }
  cues.sort((a, b) => a.startMs - b.startMs);

  /* 已确认稿：assets 下的词稿 VTT（排除 xx / xx-XX 翻译轨），按文件顺序读成行。 */
  /** @type {{ startMs: number, endMs: number, text: string, evidenceId: string }[]} */
  const confirmed = [];
  const walk = async (/** @type {string} */ rel) => {
    const dir = inside(rel);
    if (!dir) return;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = `${rel}/${entry.name}`;
      if (entry.isDirectory()) { if (!entry.name.startsWith('.')) await walk(path); continue; }
      if (!/\.vtt$/i.test(entry.name) || /\.[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*\.vtt$/i.test(entry.name)) continue;
      const file = inside(path);
      if (!file) continue;
      const text = await readText(file).catch(() => null);
      if (text == null) continue;
      const vtt = await readVtt(text);
      for (const c of Array.isArray(vtt?.cues) ? vtt.cues : []) {
        const words = String(c.text ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
        if (!words) continue;
        confirmed.push({ startMs: toMs(c.start), endMs: toMs(c.end), text: words, evidenceId: path });
      }
    }
  };
  await walk('assets');
  confirmed.sort((a, b) => a.startMs - b.startMs);
  if (!cues.length && !confirmed.length) return null;
  return { cues, confirmed };
}

async function defaultReadProject(/** @type {any} */ root) {
  const film = await import('./film.mjs');
  return film.readProjectFilm(root);
}
async function defaultReadText(/** @type {any} */ file) { return readFile(file, 'utf8'); }
async function defaultReadVtt(/** @type {any} */ text) {
  const vtt = await import('bobbyfilm/kernel/webvtt');
  return vtt.readVtt(text);
}

/**
 * 编排一次审片：读文件算摘要、探测帧率、看画面与声音、构造报告。全部本地。
 * 字幕/内容维度可选：只有调用方从工程读到已确认稿与字幕轨时传入，才做那两类确定性对照；
 * 没有词稿时保持"未检查"，不猜测、不外传。
 */
/** @param {any} input @param {any} [deps] */
export async function collect({ file, outputId, projectRev = null, fps, captions = null, content = null, durationMs = 0 }, deps = {}) {
  const {
    watch = defaultWatch, silence = defaultSilence, probe = defaultProbe,
    ffmpeg = 'ffmpeg', ffprobe = 'ffprobe',
  } = deps;
  const hash = await outputHash(file);
  const probed = Number(fps) > 0 ? { fps: Number(fps) } : await probe(file, { ffprobe });
  const rate = Number(probed.fps) > 0 ? Number(probed.fps) : 30;
  const duration = Number(durationMs) || Number(probed.durationMs) || 0;
  const [seen, silent] = await Promise.all([
    watch(file, { fps: rate, ffmpeg }),
    silence(file, { ffmpeg }),
  ]);
  const findings = [
    ...filmFindings(seen, { hash, fps: rate }),
    ...soundFindings(silent, { hash }),
  ].map((f) => (isRecord(f) ? { ...f, evidence: { .../** @type {Record<string, unknown>} */ (f.evidence), fps: rate, durationMs: duration } } : f));
  if (captions) {
    findings.push(...captionFindings(captions.cues, captions.confirmed, { hash, durationMs: duration }));
  }
  if (content) {
    findings.push(...contentFindings(content.confirmed, content.cues, {
      hash, projectRev, reportRev: content.reportRev ?? projectRev,
    }));
  }
  /* every dimension's finding says the file's real rate and length, and the report keeps them for playback/step */
  for (const f of findings) if (isRecord(f) && isRecord(f.evidence)) { f.evidence.fps = rate; f.evidence.durationMs = duration; }
  return makeReport({ outputId, hash, projectRev, findings, output: {
    fps: rate, durationMs: duration, variable: Boolean(probed.variable),
  } });
}

/** 默认画面检测：逐帧看黑帧、闪白、跳变、定格。 */
async function defaultWatch(/** @type {any} */ file, /** @type {{ fps?: number, ffmpeg?: string }} */ { fps, ffmpeg = 'ffmpeg' }) {
  const { watch } = await import('../lib/watch.mjs');
  return watch(file, { fps: fps ?? 30, ffmpeg });
}

/** 默认静音检测：ffmpeg silencedetect，解析 stderr 的 silence_start/end。 */
async function defaultSilence(/** @type {any} */ file, { ffmpeg = 'ffmpeg' } = {}) {
  const run = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-af', 'silencedetect=noise=-45dB:d=0.5', '-f', 'null', '-'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  const text = `${run.stderr ?? ''}`;
  const starts = [...text.matchAll(/silence_start:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...text.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => ({ from: s, to: Number.isFinite(ends[i]) && ends[i] > s ? ends[i] : s + 0.5 }))
    .filter((x) => x.to - x.from >= 0.5);
}

/** 默认探测：ffprobe 拿帧率、时长、尺寸、有无音轨。 */
async function defaultProbe(/** @type {any} */ file, { ffprobe = 'ffprobe' } = {}) {
  const run = spawnSync(ffprobe, ['-v', 'error', '-show_entries',
    'format=duration:stream=codec_type,width,height,r_frame_rate,avg_frame_rate', '-of', 'json', file],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  let info;
  try { info = JSON.parse(run.stdout ?? '{}'); } catch { info = {}; }
  return probeRates(info);
}

/**
 * CUT19: the real frame rate of an output. `avg_frame_rate` is what a variable-rate file averages to; when it differs
 * from `r_frame_rate`, the file is variable and stepping follows the average (the closest a fixed step can be).
 * @param {any} info ffprobe JSON
 */
export function probeRates(info) {
  const video = (Array.isArray(info?.streams) ? info.streams : []).find((/** @type {any} */ s) => s.codec_type === 'video');
  const parse = (/** @type {unknown} */ raw) => {
    const [a, b] = String(raw ?? '').split('/').map(Number);
    const r = b ? a / b : a;
    return Number.isFinite(r) && r > 0 && r <= 240 ? r : 0;
  };
  const nominal = parse(video?.r_frame_rate), average = parse(video?.avg_frame_rate);
  const fps = average || nominal || 0;
  const variable = Boolean(nominal && average && Math.abs(nominal - average) / average > 0.01);
  return {
    fps, nominalFps: nominal, variable, durationMs: toMs(info?.format?.duration),
    width: Number(video?.width) || 0, height: Number(video?.height) || 0,
    hasAudio: (Array.isArray(info?.streams) ? info.streams : []).some((/** @type {any} */ s) => s.codec_type === 'audio'),
  };
}

/**
 * One evidence frame of a registered output, as JPEG bytes, at `ms` scaled to `w`. Piped from ffmpeg, no file written.
 * @param {string} file @param {number} ms @param {number} w @param {{ ffmpeg?: string }} [opts]
 * @returns {Promise<Buffer | null>}
 */
export async function frameJpeg(file, ms, w, { ffmpeg = 'ffmpeg' } = {}) {
  const width = Math.max(32, Math.min(2048, Number(w) || 360));
  const at = Math.max(0, Number(ms) || 0);
  const run = spawnSync(ffmpeg, ['-v', 'error', '-ss', String(at / 1000), '-i', file,
    '-vf', `scale=${width}:-2`, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'],
    { maxBuffer: 12 * 1024 * 1024, windowsHide: true });
  const buf = run.stdout;
  if (run.error || run.status !== 0 || !buf || buf.length < 4) return null;
  return buf;
}

export const reviewInternals = { isRecord, toMs };
