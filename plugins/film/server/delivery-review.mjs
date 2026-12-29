// @ts-check
/**
 * Bridge from automatic pre-delivery checks (Codex §5 自动交付前检查) to the review / rework / recheck loop.
 * Real FFmpeg measurements of a registered export become findings in the review report bound to that file's hash,
 * each carrying the film and millisecond time range so the person can locate, annotate, mark `to-fix` (返修),
 * and re-check (`watched` / `listened`) via the existing review finding route. Subjective checks stay unrun.
 */
import { createHash } from 'node:crypto';
import { measureAudio, measurePicture, scanDelivery } from 'bobbyfilm/kernel/server/host-media-analyze';

const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const toMs = (/** @type {unknown} */ n) => Math.max(0, Math.round(Number(n) || 0));

/**
 * Convert `scanDelivery` findings into review findings with deterministic ids tied to the output hash.
 * @param {{ hash: string, rule?: string, findings?: any[], output?: any }} input
 */
export function deliveryFindings({ hash, rule = '1', findings = [], output = null }) {
  return (Array.isArray(findings) ? findings : []).filter(isRecord).map((f) => {
    const from = toMs(f.startMs);
    const to = Math.max(from, toMs(f.endMs));
    const kind = String(f.kind ?? 'delivery');
    const note = String(f.note ?? '');
    const evidence = isRecord(f.evidence) ? f.evidence : { source: f.evidence ?? 'program' };
    return {
      findingId: createHash('sha256').update([hash, rule, 'delivery', kind, from, to, note].join(':')).digest('hex').slice(0, 16),
      kind: `delivery-${kind}`,
      severity: 'info',
      space: 'delivery',
      rangeMs: [from, to],
      file: String(f.file ?? ''),
      evidence: {
        ...evidence,
        ms: from,
        checked: true,
        human: 'unreadable',
        ...(output && isRecord(output) ? { fps: output.fps, durationMs: output.durationMs } : {}),
      },
      note,
      status: 'pending',
      reviewer: null,
      ruleVersion: rule,
      outputHash: hash,
      canLocate: true,
      canAnnotate: true,
    };
  });
}

/**
 * Run real picture/audio measurements on a registered export file and return both the raw scan and review findings.
 * @param {string} file @param {{ hash: string, rule?: string, output?: any, skipPicture?: boolean, skipAudio?: boolean }} opts
 */
export function scanOutputForReview(file, opts) {
  const picture = opts.skipPicture ? null : measurePicture(file);
  const audio = opts.skipAudio ? null : measureAudio(file);
  const scan = scanDelivery({
    file,
    ...(picture?.ok ? { picture } : {}),
    ...(audio?.ok ? { audio } : {}),
    unrunChecks: ['连续观看', '主观听音', '用户认可'],
  });
  return { scan, findings: deliveryFindings({ hash: opts.hash, rule: opts.rule, findings: scan.findings, output: opts.output }) };
}
