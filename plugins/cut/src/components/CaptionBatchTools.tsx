/**
 * 字幕批量工具：批量改错商品名（查找替换全部）和数字完整性检查。放在字幕工作台的「行」页。
 *
 * 只改字幕可见文字，不动时间轴和声音；替换由 lib/caption-batch.ts 的纯函数完成，时间戳与词级样式保留。
 * 写入走传入的 onBatchWrite（CaptionInspector 的 write），作为一个普通撤销步骤。
 */
import React from 'react';
import { AlertTriangle, Check, Replace, ShieldCheck } from 'lucide-react';
import { useT } from 'bobbyfilm/editor/react';
import type { Vtt } from '@bobbyfilm/film/page';
import { batchReplace, checkNumberIntegrity, previewReplace, type IntegrityIssue, type ReplacePreview } from '../lib/caption-batch';

const KIND_LABEL: Record<IntegrityIssue['kind'], string> = {
  'currency-orphan': 'captionBatch.issue.currency',
  'percent-orphan': 'captionBatch.issue.percent',
  'digit-split': 'captionBatch.issue.split',
  'suspicious-range': 'captionBatch.issue.range',
};

export function CaptionBatchTools({ vtt, onBatchWrite }: { vtt: Vtt; onBatchWrite: (next: Vtt, step: string) => void }) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.${key}`);
  const [open, setOpen] = React.useState(false);
  const [find, setFind] = React.useState('');
  const [repl, setRepl] = React.useState('');
  const [skipNumbers, setSkipNumbers] = React.useState(true);
  const [done, setDone] = React.useState('');
  const [issues, setIssues] = React.useState<IntegrityIssue[] | null>(null);
  const [preview, setPreview] = React.useState<ReplacePreview | null>(null);

  const reset = (setter: (v: string) => void) => (next: string) => {
    setter(next);
    setPreview(null);
    setDone('');
  };

  const doPreview = () => {
    setDone('');
    setPreview(previewReplace(vtt, find, repl, { skipNumbers, wholeWord: false }));
  };

  const doReplace = () => {
    if (!preview || preview.changed === 0) return;
    const r = batchReplace(vtt, find, repl, { skipNumbers, wholeWord: false });
    if (r.changed > 0) onBatchWrite(r.vtt as Vtt, 'plugin.cut.captionBatch.stepReplace');
    const skipped = r.protected.length ? ` · ${x('captionBatch.skipped').replace('{n}', String(r.protected.length))}` : '';
    setDone(x('captionBatch.replaced').replace('{n}', String(r.changed)) + skipped);
    setPreview(null);
  };

  const doCheck = () => {
    const found = checkNumberIntegrity(vtt);
    setIssues(found);
    setDone(found.length ? x('captionBatch.checkFound').replace('{n}', String(found.length)) : x('captionBatch.checkClean'));
  };

  return (
    <div data-caption-batch="" className="mt-2 rounded-[8px] border border-[var(--border)]">
      <button type="button" data-caption-batch-toggle="" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <Replace size={13} className="shrink-0" />
        <span className="min-w-0 flex-1">{x('captionBatch.title')}</span>
        <span className="text-[var(--text-faint)]">{open ? '−' : '+'}</span>
      </button>
      {open ? (
        <div className="flex flex-col gap-2 border-t border-[var(--border)] px-2.5 py-2">
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
              <span className="w-10 shrink-0">{x('captionBatch.find')}</span>
              <input data-caption-batch-find="" value={find} onChange={(e) => reset(setFind)(e.target.value)} placeholder={x('captionBatch.findHint')}
                className="min-w-0 flex-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1 text-[11.5px] text-[var(--text)] outline-none" />
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
              <span className="w-10 shrink-0">{x('captionBatch.replace')}</span>
              <input data-caption-batch-repl="" value={repl} onChange={(e) => reset(setRepl)(e.target.value)} placeholder={x('captionBatch.replaceHint')}
                className="min-w-0 flex-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1 text-[11.5px] text-[var(--text)] outline-none" />
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <input type="checkbox" data-caption-batch-skip="" checked={skipNumbers} onChange={(e) => { setSkipNumbers(e.target.checked); setPreview(null); setDone(''); }} />
              {x('captionBatch.skipNumbers')}
            </label>
            <button type="button" data-caption-batch-replace="" disabled={!find} onClick={doPreview}
              className="rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] transition enabled:hover:bg-[var(--bg-hover)] disabled:opacity-40">
              {x('captionBatch.preview')}
            </button>
          </div>
          {preview ? (
            <div data-caption-batch-preview="" className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] p-2">
              <p className="text-[11px] text-[var(--text-muted)]">
                {preview.changed > 0
                  ? x('captionBatch.previewTitle').replace('{n}', String(preview.changed)).replace('{skip}', String(preview.protected.length))
                  : x('captionBatch.noChange')}
              </p>
              {preview.changes.length > 0 ? <>
                <ul data-caption-batch-preview-list="" className="mt-1.5 flex flex-col gap-1">
                  {preview.changes.slice(0, 8).map((c) => (
                    <li key={`${c.index}-${c.id}`} data-caption-batch-change="" className="text-[11px] leading-4 text-[var(--text-muted)]">
                      <b className="font-medium text-[var(--text)]">{c.id}</b>
                      <span className="block truncate" title={c.before}>{c.before}</span>
                      <span className="block truncate text-[var(--ok)]" title={c.after}>→ {c.after}</span>
                    </li>
                  ))}
                </ul>
                {preview.changes.length > 8 ? <p className="mt-1 text-[11px] text-[var(--text-faint)]">{x('captionBatch.previewMore').replace('{n}', String(preview.changes.length - 8))}</p> : null}
                <div className="mt-2 flex gap-1.5">
                  <button type="button" data-caption-batch-apply="" disabled={preview.changed === 0} onClick={doReplace}
                    className="rounded-[6px] bg-[var(--bg-accent)] px-2 py-1 text-[11.5px] text-[var(--text-on-accent)] disabled:opacity-40">
                    {x('captionBatch.apply').replace('{n}', String(preview.changed))}
                  </button>
                  <button type="button" data-caption-batch-cancel="" onClick={() => setPreview(null)}
                    className="rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)]">
                    {x('captionBatch.cancel')}
                  </button>
                </div>
              </> : null}
            </div>
          ) : null}
          <div className="border-t border-[var(--border)] pt-2">
            <button type="button" data-caption-batch-check="" onClick={doCheck}
              className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
              <ShieldCheck size={12} />{x('captionBatch.check')}
            </button>
            {issues && issues.length > 0 ? (
              <ul data-caption-batch-issues="" className="mt-1.5 flex flex-col gap-1">
                {issues.slice(0, 20).map((it, i) => (
                  <li key={`${it.id}-${i}`} className="flex items-start gap-1 text-[11px] leading-4 text-[var(--text-muted)]">
                    <AlertTriangle size={11} className="mt-0.5 shrink-0 text-[var(--warn)]" />
                    <span><b className="font-medium text-[var(--text)]">{it.id}</b> · {x(KIND_LABEL[it.kind])}：{it.detail}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {done ? <p data-caption-batch-done="" role="status" className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]"><Check size={11} className="text-[var(--ok)]" />{done}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
