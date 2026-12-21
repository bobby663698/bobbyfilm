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

/** 检测的判定规则版本；改了阈值或类别就加一，旧报告不再复用。v2 增加字幕/内容两类本地对照检测。 */
export const RULE_VERSION = '2';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {number} sec */
const toMs = (sec) => Math.round((Number(sec) || 0) * 1000);

/** @param {string} file @returns {Promise<string>} 整个文件的内容 SHA-256（不是抽样） */
export async function outputHash(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/** 一条 finding 的稳定 ID：同一摘要、同一规则、同一区间、同一类别只想一次。 */
export function findingId(hash, rule, kind, fromMs, toMs) {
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

/**
 * 字幕维度（任务书 2.5）：对照已确认稿做纯本地检查，不引入 OCR / 在线服务。
 * 只检查能确定性判定的四项：时间窗越界、重叠、缺词、限定词/数字不一致。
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
  const out = [];
  const cap = (kind, from, to, detail, severity = 'risk') => out.push({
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

  /* 缺词 / 限定词与数字：按时间就近把成片 cue 对齐到已确认行，再比归一化文本。 */
  const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const tokens = (s) => new Set(norm(s).split(/\s+/).filter(Boolean));
  const numbers = (s) => new Set(String(s).match(/\d+(?:[.,]\d+)*/g) ?? []);
  const QUALIFIER = /^(no|not|never|none|nothing|only|all|every|always|except|without|must|don't|doesn't|didn't|can't|cannot|不|没|没有|别|未|所有|全部|唯一|必须|从不|绝不)$/i;
  for (const row of ref) {
    const near = list.reduce((best, c) => {
      const gap = Math.abs(c.start - row.start);
      return gap < best.gap ? { c, gap } : best;
    }, { c: null, gap: Infinity });
    /* 找不到时间对齐的字幕（超过 1.5s）视为整行缺词。 */
    if (!near.c || near.gap > 1500) {
      cap('caption-missing', row.start, row.end, `已确认稿这一行在成片字幕里没有对应：${row.text.slice(0, 60)}`);
      continue;
    }
    const want = tokens(row.text), got = tokens(near.c.text);
    const missing = [...want].filter((w) => !got.has(w) && !numbers(row.text).has(w));
    const lostQual = missing.filter((w) => QUALIFIER.test(w));
    const lostNum = [...numbers(row.text)].filter((n) => !numbers(near.c.text).has(n));
    if (lostQual.length) {
      cap('caption-qualifier', near.c.start, near.c.end, `限定词可能缺失：${lostQual.join('、')}（对照已确认稿）`);
    }
    if (lostNum.length) {
      cap('caption-number', near.c.start, near.c.end, `数字与已确认稿不一致：${lostNum.join('、')}`);
    }
    const lostWords = missing.filter((w) => !QUALIFIER.test(w) && !/^\d/.test(w));
    if (lostWords.length) {
      cap('caption-missing-word', near.c.start, near.c.end, `字幕疑似缺词：${lostWords.slice(0, 6).join('、')}`);
    }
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
  const out = [];
  const add = (kind, from, to, detail) => out.push({
    findingId: findingId(hash, rule, kind, from, to), kind, severity: 'risk', space: 'content',
    rangeMs: [from, to], evidence: { detail, ms: from, checked: false, human: 'unconfirmed' },
    status: 'pending', reviewer: null, ruleVersion: rule, outputHash: hash,
  });

  /* 交付版本：报告记录的工程版本与审核时工程的实际版本不同，只能作对照。 */
  if (projectRev && reportRev && projectRev !== reportRev) {
    add('content-version', 0, 0, `输出版本 ${String(reportRev).slice(0, 8)} 与当前工程 ${String(projectRev).slice(0, 8)} 不同`);
  }

  const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const seen = new Map();
  for (const row of rows) {
    const from = Number(row.startMs) || 0;
    const text = norm(row.text);
    if (!text) continue;
    /* 同一时间窗附近有内容相近的字幕行即认为这条台词上了成片，否则报内容缺失。 */
    const near = list.find((c) => Math.abs(c.start - from) <= 1500 && (c.text.toLowerCase().includes(text.slice(0, 12)) || text.includes(norm(c.text).slice(0, 12))));
    if (!near) {
      const id = String(row.evidenceId ?? '').trim();
      add('content-missing', from, from, `已确认稿这一行（${String(row.text).slice(0, 40)}${id ? ` · ${id}` : ''}）在成片字幕里没有对应`);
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
 * @param {{ outputId: string, hash: string, projectRev?: string | null, findings: unknown[], rule?: string, at?: number }} input
 */
export function makeReport({ outputId, hash, projectRev = null, findings, rule = RULE_VERSION, at = Date.now() }) {
  return {
    outputId, outputHash: hash, ruleVersion: rule, projectRev: projectRev ?? null,
    findings: Array.isArray(findings) ? findings : [],
    checks: { watched: false, listened: false, evaluated: false, published: false },
    createdAt: at,
  };
}

/** 报告是否仍描述当前文件：摘要或规则变了就只能作对照。 */
export function appliesTo(report, hash, rule = RULE_VERSION) {
  return isRecord(report)
    && report.outputHash === hash
    && (report.ruleVersion ?? RULE_VERSION) === rule;
}

/**
 * 标一条 finding 为设计选择 / 待改 / 已看 / 已听。只在同一版本、同一区间上改：
 * 报告必须仍描述它绑定的摘要与规则，finding 必须还在原区间，否则拒绝。
 * @returns {Record<string, unknown>} 新的报告（不改入参）
 */
export function markFinding(report, id, { status, reviewer = null, note = '', at = Date.now() } = {}) {
  if (!isRecord(report) || !Array.isArray(report.findings)) throw Object.assign(new Error('no report'), { code: 'NO_REPORT' });
  if (!appliesTo(report, report.outputHash, report.ruleVersion)) throw Object.assign(new Error('the report is stale'), { code: 'STALE_REPORT' });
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

async function defaultReadProject(root) {
  const film = await import('./film.mjs');
  return film.readProjectFilm(root);
}
async function defaultReadText(file) { return readFile(file, 'utf8'); }
async function defaultReadVtt(text) {
  const vtt = await import('bobbyfilm/kernel/webvtt');
  return vtt.readVtt(text);
}

/**
 * 编排一次审片：读文件算摘要、探测帧率、看画面与声音、构造报告。全部本地。
 * 字幕/内容维度可选：只有调用方从工程读到已确认稿与字幕轨时传入，才做那两类确定性对照；
 * 没有词稿时保持"未检查"，不猜测、不外传。
 */
export async function collect({ file, outputId, projectRev = null, fps, captions = null, content = null, durationMs = 0 }, deps = {}) {
  const {
    watch = defaultWatch, silence = defaultSilence, probe = defaultProbe,
    ffmpeg = 'ffmpeg', ffprobe = 'ffprobe',
  } = deps;
  const hash = await outputHash(file);
  const probed = Number(fps) > 0 ? { fps: Number(fps) } : await probe(file, { ffprobe });
  const rate = probed.fps || 30;
  const [seen, silent] = await Promise.all([
    watch(file, { fps: rate, ffmpeg }),
    silence(file, { ffmpeg }),
  ]);
  const findings = [
    ...filmFindings(seen, { hash, fps: rate }),
    ...soundFindings(silent, { hash }),
  ];
  if (captions) {
    findings.push(...captionFindings(captions.cues, captions.confirmed, {
      hash, durationMs: Number(durationMs) || Number(probed.durationMs) || 0,
    }));
  }
  if (content) {
    findings.push(...contentFindings(content.confirmed, content.cues, {
      hash, projectRev, reportRev: content.reportRev ?? projectRev,
    }));
  }
  return makeReport({ outputId, hash, projectRev, findings });
}

/** 默认画面检测：逐帧看黑帧、闪白、跳变、定格。 */
async function defaultWatch(file, { fps, ffmpeg = 'ffmpeg' }) {
  const { watch } = await import('../lib/watch.mjs');
  return watch(file, { fps, ffmpeg });
}

/** 默认静音检测：ffmpeg silencedetect，解析 stderr 的 silence_start/end。 */
async function defaultSilence(file, { ffmpeg = 'ffmpeg' } = {}) {
  const run = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-af', 'silencedetect=noise=-45dB:d=0.5', '-f', 'null', '-'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  const text = `${run.stderr ?? ''}`;
  const starts = [...text.matchAll(/silence_start:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...text.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => ({ from: s, to: Number.isFinite(ends[i]) && ends[i] > s ? ends[i] : s + 0.5 }))
    .filter((x) => x.to - x.from >= 0.5);
}

/** 默认探测：ffprobe 拿帧率、时长、尺寸、有无音轨。 */
async function defaultProbe(file, { ffprobe = 'ffprobe' } = {}) {
  const run = spawnSync(ffprobe, ['-v', 'error', '-show_entries',
    'format=duration:stream=codec_type,width,height,r_frame_rate', '-of', 'json', file],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  let info;
  try { info = JSON.parse(run.stdout ?? '{}'); } catch { info = {}; }
  const video = (info.streams ?? []).find((s) => s.codec_type === 'video');
  const rate = (() => { const [a, b] = String(video?.r_frame_rate ?? '').split('/').map(Number); const r = b ? a / b : a; return r > 0 && r <= 240 ? r : 0; })();
  return {
    fps: rate, durationMs: toMs(info.format?.duration),
    width: Number(video?.width) || 0, height: Number(video?.height) || 0,
    hasAudio: (info.streams ?? []).some((s) => s.codec_type === 'audio'),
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
