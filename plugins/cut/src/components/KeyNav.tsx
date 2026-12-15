/** The clip keyframe navigator (‹ ◇ ›): shared by Transform and volume keyfields. */
import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { useT } from 'bobbyfilm/editor/react';
import type { Key } from '@bobbyfilm/film/page';

type T = ReturnType<typeof useT>;
const near = (a: number, b: number, frame: number) => Math.abs(a - b) < frame / 2;

function NavButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className="grid h-[18px] w-[15px] place-items-center rounded-[3px] text-[var(--text-muted)] hover:bg-[var(--fill-tsp)] hover:text-[var(--text)] disabled:opacity-35">
      {children}
    </button>
  );
}

export function KeyDiamond({ filled }: { filled: boolean }) {
  return (
    <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 1 11 6 6 11 1 6Z" fill={filled ? 'var(--tl-accent)' : 'none'} stroke={filled ? 'var(--tl-accent)' : 'currentColor'} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

export function KeyNav({ t, keys, on, at, frame, here: hereGiven, label: labelGiven, onDiamond, onSeek }: {
  t: T;
  keys: readonly Key[];
  on: boolean;
  at: number;
  frame: number;
  here?: boolean;
  label?: string;
  onDiamond: () => void;
  onSeek: (s: number) => void;
}) {
  const here = on && (hereGiven ?? keys.some((k) => near(k.t, at, frame)));
  const prev = on ? [...keys].reverse().find((k) => k.t < at - frame / 2) : undefined;
  const next = on ? keys.find((k) => k.t > at + frame / 2) : undefined;
  const label = !on ? t('plugin.cut.inspector.keyOutside') : here ? t('plugin.cut.inspector.keyRemove') : labelGiven ?? t('plugin.cut.inspector.keyAdd');
  return (
    <span className="flex w-[48px] shrink-0 items-center justify-end" data-key-nav={keys.length ? (here ? 'here' : 'moving') : 'still'}>
      <NavButton label={t('plugin.cut.inspector.keyPrev')} disabled={!prev} onClick={() => prev && onSeek(prev.t)}><ChevronLeft size={12} strokeWidth={1.75} /></NavButton>
      <NavButton label={label} disabled={!on} onClick={onDiamond}><KeyDiamond filled={here} /></NavButton>
      <NavButton label={t('plugin.cut.inspector.keyNext')} disabled={!next} onClick={() => next && onSeek(next.t)}><ChevronRight size={12} strokeWidth={1.75} /></NavButton>
    </span>
  );
}
