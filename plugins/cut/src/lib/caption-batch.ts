/**
 * 字幕工作台的批量文本工具：批量改错商品名（查找替换全部）和金额/数字/百分比完整性检查。
 *
 * 纯函数：不读写文件、不联网、不调模型。字幕的文本里可能夹着 WebVTT 的时间戳 `<00:00:02.000>`
 * 和词级样式标签 `<c.x>…</c>`、转义实体 `&amp;`。替换只在可见文字上进行，标签与实体原样保留，
 * 这样改词不会破坏词级定时和样式，也就不改画面之外的任何东西——字幕时间轴与声音都不动。
 */

/** 一个 cue 的可变文本可以含三类不可动的片段：时间戳、标签、实体。 */
const TOKEN = /(<(?:\d{2}:)?\d{2}:\d{2}\.\d{3}>|<\/?c(?:\.[^>]*)?>|<\/?[biu]>|&[a-z]+;|&#\d+;)/g;
/** 金额、百分比、纯数字——用于"这些行不要动"的保护与完整性检查。 */
const NUMBERISH = /(\$|¥|€|£)?\d[\d,.]*%?/;

export interface CueLike { id?: unknown; text?: unknown; start?: unknown; end?: unknown; [key: string]: unknown }
export interface VttLike { cues?: unknown; [key: string]: unknown }

export interface ReplaceResult {
  vtt: VttLike;
  /** 改了多少个 cue。 */
  changed: number;
  /** 被跳过（含数字/百分比）的 cue id 列表。 */
  protected: string[];
}

/** 一条替换预览：改前 / 改后的完整 cue 文本，及它在新 cues 数组里的位置。 */
export interface ReplaceChange {
  index: number;
  id: string;
  before: string;
  after: string;
}

/** 写入前的替换预览：给用户逐行核对，确认真要改哪些行再落盘。 */
export interface ReplacePreview {
  changes: ReplaceChange[];
  changed: number;
  /** 被跳过（含数字/百分比）的 cue id 列表。 */
  protected: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** 把 payload 切成 [可替换文字, 不可动 token] 交替的片段。 */
function tokenize(payload: string): Array<{ edit: boolean; value: string }> {
  const out: Array<{ edit: boolean; value: string }> = [];
  let last = 0;
  for (const m of payload.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ edit: true, value: payload.slice(last, at) });
    out.push({ edit: false, value: m[0] });
    last = at + m[0].length;
  }
  if (last < payload.length) out.push({ edit: true, value: payload.slice(last) });
  return out;
}

export interface ReplaceOptions {
  skipNumbers?: boolean;
  wholeWord?: boolean;
  caseSensitive?: boolean;
  /** cue indices excluded from replacement (the user unticks them in the preview) */
  exclude?: readonly number[];
}

function replaceInPayload(payload: string, find: string, repl: string, options: ReplaceOptions): string {
  if (!find) return payload;
  const parts = tokenize(payload);
  const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /* ASCII words get \b; a Chinese phrase is bounded by ASCII letters/digits so 买苹果手机 still matches 苹果 */
  const ascii = /^[A-Za-z0-9_]+$/.test(find);
  const head = options.wholeWord ? (ascii ? '\\b' : '(?<![A-Za-z0-9_])') : '';
  const tail = options.wholeWord ? (ascii ? '\\b' : '(?![A-Za-z0-9_])') : '';
  const re = new RegExp(`${head}${escaped}${tail}`, options.caseSensitive ? 'g' : 'gi');
  return parts.map((p) => p.edit ? p.value.replace(re, () => repl) : p.value).join('');
}

function hasNumber(payload: string): boolean {
  return tokenize(payload).some((p) => p.edit && NUMBERISH.test(p.value));
}

function planReplace(vtt: VttLike, find: string, repl: string, options: ReplaceOptions = {}) {
  const cues = Array.isArray(vtt.cues) ? vtt.cues : [];
  const excluded = new Set(options.exclude ?? []);
  const nextCues: unknown[] = [];
  const changes: ReplaceChange[] = [];
  const protectedIds: string[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const raw = cues[i];
    if (!isObj(raw)) { nextCues.push(raw); continue; }
    const payload = text(raw.text);
    const id = text(raw.id) || `cue${i + 1}`;
    if (excluded.has(i)) { nextCues.push(raw); continue; }
    if (options.skipNumbers && hasNumber(payload)) {
      protectedIds.push(id);
      nextCues.push(raw);
      continue;
    }
    const next = replaceInPayload(payload, find, repl, options);
    if (next === payload) { nextCues.push(raw); continue; }
    changes.push({ index: i, id, before: payload, after: next });
    nextCues.push({ ...raw, text: next });
  }
  return { cues: nextCues, changes, protected: protectedIds, changed: changes.length };
}

/** 先算替换结果给用户看，不改入参、不写盘。 */
export function previewReplace(vtt: VttLike, find: string, repl: string, options: ReplaceOptions = {}): ReplacePreview {
  const { changes, protected: protectedIds, changed } = planReplace(vtt, find, repl, options);
  return { changes, changed, protected: protectedIds };
}

/**
 * 批量替换所有 cue 的可见文字。skipNumbers=true 时跳过含金额/数字/百分比的行（保护 `$1,299`、`30%`）。
 * wholeWord=true 时英文按完整词匹配、中文按自然边界；exclude 可逐行排除。
 * 不改时间、不改 id、不改标签；返回新对象，不改入参。
 */
export function batchReplace(vtt: VttLike, find: string, repl: string, options: ReplaceOptions = {}): ReplaceResult {
  const { cues, protected: protectedIds, changed } = planReplace(vtt, find, repl, options);
  return { vtt: { ...vtt, cues }, changed, protected: protectedIds };
}

export interface IntegrityIssue {
  /** cue 的 id（或序号）。 */
  id: string;
  /** 问题类型。 */
  kind: 'currency-orphan' | 'percent-orphan' | 'digit-split' | 'suspicious-range';
  /** 给人看的说明。 */
  detail: string;
}

/**
 * 数字完整性检查：找出金额符号后没有数字、`%` 前没有数字、数字被标点拆断、以及 `1,299` 这类
 * 可能漏逗号的写法。只报可确定性判定的可疑点，不猜测正确值；交给真人核对。
 */
export function checkNumberIntegrity(vtt: VttLike): IntegrityIssue[] {
  const cues = Array.isArray(vtt.cues) ? vtt.cues : [];
  const issues: IntegrityIssue[] = [];
  cues.forEach((raw, i) => {
    if (!isObj(raw)) return;
    const id = text(raw.id) || `cue${i + 1}`;
    const plain = tokenize(text(raw.text)).filter((p) => p.edit).map((p) => p.value).join('');
    /* 货币符号后面没有数字；"$ 1,299" 这种数字前有空格的写法是合法的 */
    if (/[$¥￥€£](?!\s*\d)/.test(plain)) {
      issues.push({ id, kind: 'currency-orphan', detail: '货币符号后面没有金额数字' });
    }
    /* 百分号前面没有数字；"30 %" 是合法的 */
    if (/(^|[^\d,\s])\s*%/.test(plain)) {
      issues.push({ id, kind: 'percent-orphan', detail: '百分号前面没有数字' });
    }
    /* 数字被空格拆开，如 "1 299"、"3 0%" */
    if (/\d\s+\d/.test(plain)) {
      issues.push({ id, kind: 'digit-split', detail: '数字中间有空格，可能漏字或多断' });
    }
    /* 金额/数量里的四位数没有千位分隔（可能是 1299 而非 1,299）；年份、型号（2026年、2026款）不报 */
    for (const m of plain.matchAll(/(?<![\d,.])\d{4,}(?![\d,.])/g)) {
      const after = plain.slice(m.index! + m[0].length);
      if (/^(?:年|款|代|月|日|号|系)/.test(after)) continue;
      const before = plain.slice(Math.max(0, m.index! - 3), m.index);
      const nearAfter = after.slice(0, 4);
      if (/(?:[$¥￥€£]\s*|共|约|售价|价格|原价|现价|总价|仅需)\s*$/.test(before) || /^\s*(?:元|块|人|份|个|件|单|次|天|米|克|kg|ml)(?![A-Za-z])/i.test(nearAfter)) {
        issues.push({ id, kind: 'suspicious-range', detail: `四位数 ${m[0]} 未写千位分隔符，请核对` });
      }
    }
  });
  return issues;
}
