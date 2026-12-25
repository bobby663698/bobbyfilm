/**
 * Show a finished export on a phone over the same Wi-Fi (the export tray's "View on phone").
 *
 * Asks the film server to open a short-lived, one-file LAN share, then shows its URL as a QR code. The share is closed
 * when the dialog goes away (including when Editor stops, server side). The phone only needs to be on the same network.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, Copy, Loader2, Smartphone, X } from 'lucide-react';

import { pluginApi } from '@/lib/plugin-api';
import { useT } from '@/i18n';
import { LARGE_DIALOG, LARGE_DIALOG_SURFACE } from './dialog-chrome';
import { svg as qrSvg } from '@/lib/qrcode';

interface ShareInfo {
  url: string;
  addresses: string[];
  port: number;
}

export function PhoneShareDialog({ projectId, jobId, name, onClose }: {
  projectId: string;
  jobId: string;
  name: string;
  onClose: () => void;
}) {
  const t = useT();
  const [info, setInfo] = React.useState<ShareInfo | null>(null);
  const [error, setError] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const dialog = React.useRef<HTMLDivElement>(null);
  const base = `projects/${encodeURIComponent(projectId)}/exports/${encodeURIComponent(jobId)}/share`;

  React.useEffect(() => {
    let live = true;
    const raf = requestAnimationFrame(() => dialog.current?.focus({ preventScroll: true }));
    pluginApi('film').request<ShareInfo>(base, { method: 'POST', json: {} }).then((r) => {
      if (live) setInfo(r);
    }).catch((e) => {
      if (live) setError(e instanceof Error ? e.message : String(e));
    });
    const close = () => {
      if (!live) return;
      live = false;
      void pluginApi('film').request(base, { method: 'DELETE', json: {} }).catch(() => {});
    };
    return () => { cancelAnimationFrame(raf); close(); };
  }, [base]);

  if (typeof document === 'undefined') return null;
  const x = (key: string) => t(`phoneShare.${key}`);
  const qr = info ? qrSvg(info.url, { scale: 6, quiet: 4 }) : '';
  const copy = () => {
    if (!info) return;
    void navigator.clipboard?.writeText(info.url).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };

  return createPortal(
    <div className={LARGE_DIALOG} style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={x('title')}
        tabIndex={-1}
        className={LARGE_DIALOG_SURFACE}
        style={{ width: 'min(400px, calc(100vw - 32px))', maxHeight: 'calc(100vh - 48px)', overflow: 'hidden', outline: 'none' }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}
      >
        <header className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <Smartphone size={17} className="shrink-0 text-[var(--accent)]" />
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--text)]" title={name}>{x('title')}</h2>
          <button type="button" aria-label={t('confirm.cancel')} onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={16} /></button>
        </header>

        <div className="flex flex-col items-center px-4 py-5">
          {error ? (
            <p role="alert" className="flex items-start gap-2 text-[12.5px] leading-snug text-[var(--err)]">
              <CircleAlert size={15} className="mt-px shrink-0" />{error}
            </p>
          ) : !info ? (
            <p className="flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
              <Loader2 size={15} className="animate-spin" />{x('starting')}
            </p>
          ) : (
            <>
              <div className="rounded-xl border border-[var(--border)] bg-white p-2" dangerouslySetInnerHTML={{ __html: qr }} />
              <p className="mt-3 text-center text-[12.5px] leading-snug text-[var(--text-muted)]">{x('hint')}</p>
              <div className="mt-3 flex w-full items-center gap-2 rounded-lg bg-[var(--bg-field)] px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]" title={info.url}>{info.url}</span>
                <button type="button" onClick={copy} aria-label={x('copy')} title={x('copy')}
                  className="shrink-0 rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                  <Copy size={14} />
                </button>
              </div>
              {copied ? <p className="mt-1 text-[11.5px] text-[var(--ok)]">{x('copied')}</p> : null}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
