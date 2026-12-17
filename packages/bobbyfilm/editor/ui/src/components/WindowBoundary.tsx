/**
 * The window's own last resort: if anything in it fails to draw, this says so and offers the way back, instead of a
 * blank window. It sits above everything else (main.tsx), so a page that fails does not take the rest of the
 * window with it; what failed is named, so the person can say what happened.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { errorMessage } from './window-error';

class Held extends React.Component<{ children: React.ReactNode }, { failed: boolean; what: string }> {
  override state = { failed: false, what: '' };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, what: errorMessage(error) };
  }
  override componentDidCatch(error: unknown) {
    console.error('[editor] the window could not be drawn', error);
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <ErrorPage what={this.state.what} />;
  }
}

/** What the person sees when the window could not be drawn. */
function ErrorPage({ what }: { what: string }) {
  const t = useT();
  return (
    <div role="alert" className="flex h-full w-full flex-col items-center justify-center gap-5 bg-[var(--bg-panel)] px-8 text-center">
      <h1 className="text-[19px] font-medium text-[var(--text)]">{t('windowError.title')}</h1>
      <p className="max-w-[46ch] text-[14px] leading-relaxed text-[var(--text-muted)]">{t('windowError.note')}</p>
      {what ? (
        <pre className="max-w-[70ch] overflow-auto rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-left text-[12px] leading-relaxed text-[var(--text-faint)]">{what}</pre>
      ) : null}
      <div className="flex gap-3">
        <button type="button" className="side-page-quiet" onClick={() => location.reload()}>{t('windowError.reload')}</button>
      </div>
    </div>
  );
}

/** What the window is drawn inside: nothing in it can leave the window blank. */
export function WindowBoundary({ children }: { children: React.ReactNode }) {
  return <Held>{children}</Held>;
}
