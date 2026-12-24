/**
 * 字幕批量工具：批量改错商品名（查找替换全部）和数字完整性检查。放在字幕工作台的「行」页。
 *
 * 只改字幕可见文字，不动时间轴和声音；替换由 lib/caption-batch.ts 的纯函数完成，时间戳与词级样式保留。
 * 英文默认整词匹配（避免 bag 改掉 baggage），预览列出全部可滚动行并可逐行排除；
 * 写入走传入的 onBatchWrite（CaptionInspector 的 write），等待真实落盘结果后才报完成。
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

export function CaptionBatchTools({ vtt, onBatchWrite }: {
  vtt: Vtt;
  onBatchWrite: (next: Vtt, step: string) => Promise<string | null> | void;
}) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.${key}`);
  const [open, setOpen] = React.useState(false);
  const [find, setFind] = React.useState('');
  const [repl, setRepl] = React.useState('');
  const [skipNumbers, setSkipNumbers] = React.useState(true);
  const [wholeWord, setWholeWord] = React.useState(true);
  const [caseSensitive, setCaseSensitive] = React.useState(false);
  const [excluded, setExcluded] = React.useState<number[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState('');
  const [failed, setFailed] = React.useState('');
  const [issues, setIssues] = React.useState<IntegrityIssue[] | null>(null);
  const [preview, setPreview] = React.useState<ReplacePreview | null>(null);

  const options = () => ({ skipNumbers, wholeWord, caseSensitive, exclude: excluded });
  const clearFeedback = () => { setDone(''); setFailed(''); };

  const reset = (setter: (v: string) => void) => (next: string) => {
    setter(next);
    setPreview(null);
    setExcluded([]);
    clearFeedback();
  };

  const doPreview = () => {
    clearFeedback();
    setExcluded([]);
    setPreview(previewReplace(vtt, find, repl, options()));
  };

  const activeChanges = preview?.changes.filter((c) => !excluded.includes(c.index)) ?? [];
  const doReplace = async () => {
    if (!preview || busy || !activeChanges.length) return;
    setBusy(true);
    clearFeedback();
    try {
      const r = batchReplace(vtt, find, repl, options());
      const why = await onBatchWrite(r.vtt as Vtt, 'plugin.cut.captionBatch.stepReplace');
      if (why) {
        /* the file did not change: keep the input and preview so the user can retry */
        setFailed(`${x('captionBatch.writeFailed')}：${why}`);
        return;
      }
      const skipped = r.protected.length ? ` · ${x('captionBatch.skipped').replace('{n}', String(r.protected.length))}` : '';
      setDone(x('captionBatch.replaced').replace('{n}', String(r.changed)) + skipped);
      setPreview(null);
      setExcluded([]);
    } catch (e) {
      setFailed(`${x('captionBatch.writeFailed')}：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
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
              <input type="checkbox" data-caption-batch-whole="" checked={wholeWord} onChange={(e) => { setWholeWord(e.target.checked); setPreview(null); setExcluded([]); clearFeedback(); }} />
              {x('captionBatch.wholeWord')}
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <input type="checkbox" data-caption-batch-case="" checked={caseSensitive} onChange={(e) => { setCaseSensitive(e.target.checked); setPreview(null); setExcluded([]); clearFeedback(); }} />
              {x('captionBatch.caseSensitive')}
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <input type="checkbox" data-caption-batch-skip="" checked={skipNumbers} onChange={(e) => { setSkipNumbers(e.target.checked); setPreview(null); setExcluded([]); clearFeedback(); }} />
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
                {activeChanges.length > 0
                  ? x('captionBatch.previewTitle').replace('{n}', String(activeChanges.length)).replace('{skip}', String(preview.protected.length))
                  : x('captionBatch.noChange')}
              </p>
              {preview.changes.length > 0 ? <>
                <ul data-caption-batch-preview-list="" className="mt-1.5 flex max-h-[240px] flex-col gap-1 overflow-y-auto pr-1">
                  {preview.changes.map((c) => {
                    const checked = !excluded.includes(c.index);
                    return (
                      <li key={`${c.index}-${c.id}`} data-caption-batch-change="" className="rounded border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1 text-[11px] leading-4 text-[var(--text-muted)]">
                        <label className="flex cursor-pointer items-start gap-1.5">
                          <input type="checkbox" data-caption-batch-include="" checked={checked} title={x('captionBatch.excludeHint')}
                            onChange={(e) => setExcluded((old) => e.target.checked ? old.filter((i) => i !== c.index) : [...old, c.index])} />
                          <span className="min-w-0 flex-1">
                            <b className="font-medium text-[var(--text)]">{c.id}</b>
                            <span className="block break-words" title={c.before}>{c.before}</span>
                            <span className="block break-words text-[var(--ok)]" title={c.after}>→ {c.after}</span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-2 flex gap-1.5">
                  <button type="button" data-caption-batch-apply="" disabled={busy || activeChanges.length === 0} onClick={() => void doReplace()}
                    className="rounded-[6px] bg-[var(--bg-accent)] px-2 py-1 text-[11.5px] text-[var(--text-on-accent)] disabled:opacity-40">
                    {busy ? x('captionBatch.saving') : x('captionBatch.apply').replace('{n}', String(activeChanges.length))}
                  </button>
                  <button type="button" data-caption-batch-cancel="" disabled={busy} onClick={() => { setPreview(null); setExcluded([]); }}
                    className="rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] disabled:opacity-40">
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
          {failed ? <p data-caption-batch-failed="" role="alert" className="flex items-center gap-1 text-[11px] text-[var(--err)]"><AlertTriangle size={11} />{failed}</p> : null}
          {done ? <p data-caption-batch-done="" role="status" className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]"><Check size={11} className="text-[var(--ok)]" />{done}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
