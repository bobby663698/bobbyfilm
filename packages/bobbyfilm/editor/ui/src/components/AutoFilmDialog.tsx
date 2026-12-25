/**
 * One sentence → a twelve-second film draft. The project is created, its title card page is written through the film
 * plugin, and one page clip is inserted on the timeline. No model call or network access is needed.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Sparkles, X } from 'lucide-react';

import { api } from '@/api';
import { pluginApi } from '@/lib/plugin-api';
import { useT } from '@/i18n';
import { buildAutoFilm } from '@/lib/auto-film';
import { LARGE_DIALOG, LARGE_DIALOG_SURFACE } from './dialog-chrome';

export function AutoFilmDialog({ open, onDone, onClose }: {
  open: boolean;
  onDone: (projectId: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [prompt, setPrompt] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const input = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setPrompt('');
    setError('');
    setBusy(false);
    const raf = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const create = async () => {
    if (busy || !prompt.trim()) return;
    setBusy(true);
    setError('');
    const x = (key: string) => t(`autoFilm.${key}`);
    try {
      const plan = buildAutoFilm(prompt, [
        x('defaultTitle'), x('defaultPoint1'), x('defaultPoint2'), x('defaultPoint3'),
      ]);
      const project = await api.newProject(plan.name);
      const film = pluginApi('film');
      const base = `projects/${encodeURIComponent(project.id)}`;
      await film.request(`${base}/film`, { method: 'POST', json: {} });
      await film.request(`${base}/transition-pages`, { method: 'POST', json: { name: plan.page.name, html: plan.page.html } });
      await film.request(`${base}/edit`, { method: 'POST', json: { base: null, ops: [
        { op: 'stage', w: 1920, h: 1080 },
        { op: 'insert', clip: { src: plan.clip.src, at: plan.clip.at, time: plan.clip.time }, at: plan.clip.at },
      ] } });
      onDone(project.id);
      onClose();
    } catch (e) {
      setError(x('failed').replace('{error}', e instanceof Error ? e.message : String(e)));
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const x = (key: string) => t(`autoFilm.${key}`);

  return createPortal(
    <div className={LARGE_DIALOG} style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={x('title')}
        tabIndex={-1}
        autoFocus
        className={LARGE_DIALOG_SURFACE}
        style={{ width: 'min(520px, calc(100vw - 32px))', maxHeight: 'min(640px, calc(100vh - 48px))', overflow: 'hidden', outline: 'none' }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !busy) { e.preventDefault(); onClose(); } }}
      >
        <header className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <Sparkles size={17} className="shrink-0 text-[var(--accent)]" aria-hidden />
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--text)]">{x('title')}</h2>
          <button type="button" aria-label={t('confirm.cancel')} disabled={busy} onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50"><X size={16} /></button>
        </header>

        <div className="px-4 py-4">
          <p className="mb-3 text-[12.5px] leading-snug text-[var(--text-muted)]">{x('hint')}</p>
          <textarea
            ref={input}
            value={prompt}
            rows={4}
            data-auto-film-prompt=""
            placeholder={x('placeholder')}
            aria-label={x('title')}
            disabled={busy}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void create();
              }
            }}
            className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2 text-[14px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] disabled:opacity-60"
          />
          {error ? <p role="alert" className="mt-2 text-[12px] leading-snug text-[var(--text)]">{error}</p> : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
          <button type="button" disabled={busy} onClick={onClose}
            className="h-8 rounded-lg border border-[var(--border)] px-3 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-50">{t('confirm.cancel')}</button>
          <button type="button" disabled={busy || !prompt.trim()} data-auto-film-create="" onClick={() => void create()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[12.5px] font-medium text-[var(--bg-panel)] disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Sparkles size={14} aria-hidden />}
            {busy ? x('creating') : x('create')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
