/**
 * The first controlled edit: one silent picture over a chosen 4–6 second span. The plan and the candidate come from
 * the film library's server (`assist/preview`), which checks that nothing else in the film would change. This panel
 * only shows what was decided and asks the person; the ordinary edit route does the write and keeps the undo step.
 */
export type AssistPreview = {
  plan: { planId: string; baseRev: string; filmMs: [number, number]; src: string; clipId: string; sourceClipId?: string; overlayId?: string; volume: number };
  ops: unknown[];
  candidate: unknown;
  verdict: { verdict: 'allow' | 'reject'; reason: { code: string; message?: string } | null };
  rev: string;
};

type Props = {
  preview: AssistPreview;
  showCandidate: boolean;
  busy: boolean;
  text: (key: string) => string;
  onToggle: () => void;
  onConfirm: () => void;
  onCancel: () => void;
};

export function BrollPanel({ preview, showCandidate, busy, text, onToggle, onConfirm, onCancel }: Props) {
  const allowed = preview.verdict.verdict === 'allow';
  const ms = (n: number) => `${(n / 1000).toFixed(2)}s`;
  return (
    <div className="mt-1 rounded border border-[var(--border)] p-2" role="region" aria-label={text('title')} data-assist-preview="1" data-view={showCandidate ? 'candidate' : 'original'}>
      <div className="font-medium">{text('title')}</div>
      <p className="mt-0.5 text-[var(--text-muted)]">{text('summary')}</p>
      <p className="mt-0.5">{text('range').replace('{from}', ms(preview.plan.filmMs[0])).replace('{to}', ms(preview.plan.filmMs[1]))}</p>
      <p className="mt-0.5 truncate text-[var(--text-muted)]" title={preview.plan.src}>{text('source').replace('{src}', preview.plan.src.split(/[\\/]/).pop() ?? preview.plan.src)}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <button type="button" className="rounded border border-[var(--border)] px-2 py-1 hover:bg-[var(--bg-hover)]" onClick={onToggle}>
          {showCandidate ? text('showOriginal') : text('showCandidate')}
        </button>
        <span className="text-[var(--text-muted)]">{showCandidate ? text('candidateNote') : text('originalNote')}</span>
      </div>
      {allowed ? <p className="mt-1 text-[var(--ok)]">{text('safe')}</p>
        : <p className="mt-1 text-[var(--err)]" role="alert">{text('reject').replace('{code}', preview.verdict.reason?.code ?? 'UNKNOWN')}{preview.verdict.reason?.message ? ` ${preview.verdict.reason.message}` : ''}</p>}
      <div className="mt-1 flex flex-wrap gap-2">
        <button type="button" disabled={!allowed || busy} className="rounded bg-[var(--accent)] px-2 py-1 text-[var(--bg)] disabled:opacity-50" onClick={onConfirm}>{busy ? text('applying') : text('confirm')}</button>
        <button type="button" disabled={busy} className="rounded px-2 py-1 hover:bg-[var(--bg-hover)]" onClick={onCancel}>{text('cancel')}</button>
      </div>
    </div>
  );
}
