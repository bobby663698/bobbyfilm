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
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

/** 检测的判定规则版本；改了阈值或类别就加一，旧报告不再复用。 */
export const RULE_VERSION = '1';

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

/** 编排一次审片：读文件算摘要、探测帧率、看画面与声音、构造报告。全部本地。 */
export async function collect({ file, outputId, projectRev = null, fps }, deps = {}) {
  const {
    watch = defaultWatch, silence = defaultSilence, probe = defaultProbe,
    ffmpeg = 'ffmpeg', ffprobe = 'ffprobe',
  } = deps;
  const hash = await outputHash(file);
  const rate = Number(fps) > 0 ? Number(fps) : (await probe(file, { ffprobe })).fps || 30;
  const [seen, silent] = await Promise.all([
    watch(file, { fps: rate, ffmpeg }),
    silence(file, { ffmpeg }),
  ]);
  const findings = [
    ...filmFindings(seen, { hash, fps: rate }),
    ...soundFindings(silent, { hash }),
  ];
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
