/**
 * 批量审片中心的聚合逻辑：把「某工程所有导出输出的全部审片报告」和「导出任务状态」拼成一张人能读的表。
 *
 * 这是纯函数：不读写文件、不联网、不调模型，也不改入参。这样它能被反例测试固定住，界面只负责呈现。
 *
 * 事实来源（都在别处已有，这里只是归拢）：
 * - 报告：filmApi.reviews(projectId) → { reports: Record<outputId, FilmReview[]> }，每个 output 的数组「新的在前」；
 * - 判定：报告绑 outputHash + ruleVersion（review.mjs），重导出后旧报告进 history，只作对照，人工结论不继承；
 * - 导出任务：listExports(projectId) → ExportJob[]，带 status / error / outputs（入队状态、失败原因、成片文件）。
 *
 * 界面约定：
 * - 一行 = 一份报告（一个成片版本）；同一 output 的第 2 份及以后标 isHistory，只读对照；
 * - 待改 = status 'to-fix' 的 finding 数；已确认 = 'watched' 或 'listened' 的 finding 去重计数；
 * - 是否入队 = 该输出对应的导出任务处于 waiting/running；失败原因取任务的 error；
 * - 点开一行进入已有 ReviewPanel 做连续看听、回时间线、逐条标记——这里不重复实现这些。
 */

/** 只取用得到的字段，结构来自 film 的 FilmReview / FilmFinding / ExportJob，用宽类型避免跨包耦合。
 *  不加索引签名，这样真实的 FilmReview 等接口能直接传入，运行时一律用 isObj 收窄后再读字段。 */
export interface ReviewFindingLike {
  findingId?: unknown;
  status?: unknown;
  rangeMs?: unknown;
}
export interface ReviewReportLike {
  outputId?: unknown;
  outputHash?: unknown;
  ruleVersion?: unknown;
  createdAt?: unknown;
  findings?: unknown;
}
export interface ExportJobLike {
  id?: unknown;
  label?: unknown;
  name?: unknown;
  status?: unknown;
  error?: unknown;
  outputs?: unknown;
}

export interface ReviewRow {
  /** 导出输出 id（也是审片面板的 jobId）。 */
  outputId: string;
  /** 给人看的版本名：导出时的 label，退回 name，再退回 id。 */
  name: string;
  /** 报告绑定的内容摘要前 8 位；同一工程改字重导出会变。 */
  hash: string;
  /** 规则版本。 */
  ruleVersion: string;
  createdAt: number;
  /** finding 总数。 */
  problems: number;
  /** status = to-fix 的条数。 */
  toFix: number;
  /** watched 或 listened 至少一项的条数（同一条只算一次）。 */
  confirmed: number;
  /** 最早一条问题的起始毫秒；没有问题为 null。 */
  firstProblemMs: number | null;
  /** 同一输出的旧报告：只作对照，不可再标人工结论。 */
  isHistory: boolean;
  /** 对应导出任务正在队列或运行中。 */
  queued: boolean;
  /** 导出失败原因；没有失败为 null。 */
  failure: string | null;
  /** 成片文件路径（进审片面板要用）；导出任务找不到时为 null。 */
  file: string | null;
  /** 该输出是否有可用的当前报告（数组第一份）。 */
  hasLive: boolean;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 把报告和导出任务拼成行。新的报告排在前；同一输出的历史报告跟在它后面，标 isHistory。
 * @param reports key = outputId，value = 报告数组（新在前）
 * @param jobs 导出任务列表
 */
export function aggregateReviews(
  reports: Record<string, ReviewReportLike[]> | null | undefined,
  jobs: readonly ExportJobLike[] | null | undefined,
): ReviewRow[] {
  const byOutput = new Map<string, ExportJobLike>();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const id = text(job?.id);
    if (id) byOutput.set(id, job);
  }

  const rows: ReviewRow[] = [];
  for (const [outputId, list] of Object.entries(isObj(reports) ? reports : {})) {
    if (!Array.isArray(list)) continue;
    const job = byOutput.get(outputId);
    const queued = job?.status === 'waiting' || job?.status === 'running';
    const failure = job?.status === 'failed' ? (text(job.error) || '导出失败') : null;
    const outputs = Array.isArray(job?.outputs) ? job.outputs : [];
    const file = outputs.find((p) => typeof p === 'string' && p.length > 0) ?? null;
    const name = text(job?.label) || text(job?.name) || outputId;

    list.forEach((report, index) => {
      if (!isObj(report)) return;
      const findings = (Array.isArray(report.findings) ? report.findings : []).filter(isObj) as ReviewFindingLike[];
      let toFix = 0;
      let confirmed = 0;
      let first = Infinity;
      for (const f of findings) {
        if (f.status === 'to-fix') toFix += 1;
        if (f.status === 'watched' || f.status === 'listened') confirmed += 1;
        if (Array.isArray(f.rangeMs) && typeof f.rangeMs[0] === 'number' && Number.isFinite(f.rangeMs[0])) {
          first = Math.min(first, f.rangeMs[0] as number);
        }
      }
      rows.push({
        outputId,
        name,
        hash: text(report.outputHash).slice(0, 8),
        ruleVersion: text(report.ruleVersion) || '1',
        createdAt: num(report.createdAt),
        problems: findings.length,
        toFix,
        confirmed,
        firstProblemMs: Number.isFinite(first) ? first : null,
        isHistory: index > 0,
        queued,
        failure,
        file,
        hasLive: index === 0,
      });
    });
  }

  rows.sort((a, b) => b.createdAt - a.createdAt || (a.outputId < b.outputId ? -1 : a.outputId > b.outputId ? 1 : 0));
  return rows;
}

/** 表格顶部的汇总：待审版本、历史版本、待改总数、已确认总数。 */
export function summarize(rows: readonly ReviewRow[]) {
  let versions = 0;
  let history = 0;
  let toFix = 0;
  let confirmed = 0;
  let failed = 0;
  let queued = 0;
  for (const r of rows) {
    if (r.hasLive) versions += 1; else history += 1;
    if (r.hasLive) { toFix += r.toFix; confirmed += r.confirmed; }
    if (r.hasLive && r.failure) failed += 1;
    if (r.hasLive && r.queued) queued += 1;
  }
  return { versions, history, toFix, confirmed, failed, queued };
}
