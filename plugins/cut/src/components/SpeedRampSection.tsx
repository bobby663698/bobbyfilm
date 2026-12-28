/**
 * The speed-curve section (06) in Cut's inspector: 0.1×–10× from one speed to another through one of the six
 * shapes, with a live curve preview and the resulting length before anything is written. Applying writes ordinary
 * split + speed + move edits (lib/speed-ramp), so one curve is one undo step and preview/export stay identical.
 */
import * as React from 'react';
import { useT } from 'bobbyfilm/editor/react';
import {
  SPEED_CURVE_SHAPES, SPEED_CURVE_MIN, SPEED_CURVE_MAX, buildSpeedCurve, shapeAt,
  type SpeedCurveShape,
} from '../lib/speed-ramp';

type T = ReturnType<typeof useT>;

export interface SpeedRampValue { from: number; to: number; shape: SpeedCurveShape }

const clampSpeed = (n: number) => Math.min(SPEED_CURVE_MAX, Math.max(SPEED_CURVE_MIN, Math.round(n * 100) / 100));

/** Small SVG of the speed over the clip's own time; the same shape drives the rendered frames. */
function CurvePreview({ from, to, shape }: SpeedRampValue) {
  const w = 160, h = 44, pad = 4;
  const path = Array.from({ length: 33 }, (_, i) => {
    const u = i / 32;
    const v = from + (to - from) * shapeAt(shape, u);
    const y = h - pad - ((v - SPEED_CURVE_MIN) / (SPEED_CURVE_MAX - SPEED_CURVE_MIN)) * (h - pad * 2);
    return `${i === 0 ? 'M' : 'L'}${(pad + u * (w - pad * 2)).toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="speed curve" data-speed-curve-preview="">
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="var(--line)" strokeWidth="1" />
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="var(--line)" strokeWidth="1" />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A speed number typed in: `1.5`, `1.5×` or `150%`; null when it is not inside 0.1×–10×. */
function speedOf(text: string): number | null {
  const s = text.trim().replace(',', '.');
  const pct = /^(\d+(?:\.\d+)?|\.\d+)\s*%$/.exec(s);
  const v = pct ? Number(pct[1]) / 100 : /^(\d+(?:\.\d+)?|\.\d+)\s*[x×]?$/i.exec(s) ? Number(RegExp.$1) : NaN;
  return Number.isFinite(v) && v >= SPEED_CURVE_MIN - 1e-9 && v <= SPEED_CURVE_MAX + 1e-9 ? clampSpeed(v) : null;
}

export function SpeedRampSection({
  t, sourceMs, onApply, busy = false,
}: {
  t: T;
  /** Source length of the selected clip, in ms; null when it has no source to ramp. */
  sourceMs: number | null;
  onApply: (ramp: SpeedRampValue) => Promise<string | null>;
  busy?: boolean;
}) {
  const [fromText, setFromText] = React.useState('1');
  const [toText, setToText] = React.useState('2');
  const [shape, setShape] = React.useState<SpeedCurveShape>('easeInOut');
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [working, setWorking] = React.useState(false);
  const from = speedOf(fromText), to = speedOf(toText);
  const curve = sourceMs != null && from != null && to != null
    ? buildSpeedCurve({ srcIn: 0, srcOut: sourceMs / 1000, from, to, shape }) : null;
  const apply = () => {
    if (!curve?.ok || !from || !to || busy || working) return;
    setWorking(true);
    setRefusal(null);
    void onApply({ from, to, shape }).then((why) => {
      setWorking(false);
      if (why) setRefusal(why);
    });
  };
  return (
    <section className="flex flex-col gap-2 border-t border-[var(--line)] px-3 py-2.5" data-speed-ramp-section="">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-[var(--text)]">{t('plugin.cut.inspector.speedCurve')}</span>
        <CurvePreview from={from ?? 1} to={to ?? 1} shape={shape} />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
          {t('plugin.cut.inspector.speedCurveFrom')}
          <input type="text" value={fromText} onChange={(e) => setFromText(e.target.value)} aria-label={t('plugin.cut.inspector.speedCurveFrom')}
            className="w-full rounded-[6px] border border-[var(--line)] bg-[var(--bg-field)] px-1.5 py-0.5 text-[12px] text-[var(--text)]" />
        </label>
        <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
          {t('plugin.cut.inspector.speedCurveTo')}
          <input type="text" value={toText} onChange={(e) => setToText(e.target.value)} aria-label={t('plugin.cut.inspector.speedCurveTo')}
            className="w-full rounded-[6px] border border-[var(--line)] bg-[var(--bg-field)] px-1.5 py-0.5 text-[12px] text-[var(--text)]" />
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        {SPEED_CURVE_SHAPES.map((s) => (
          <button key={s} type="button" data-speed-curve-shape={s}
            aria-pressed={shape === s}
            onClick={() => setShape(s)}
            className={`rounded-[6px] px-2 py-0.5 text-[11px] ${shape === s ? 'bg-[var(--accent)] text-[var(--accent-contrast)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            {t(`plugin.cut.inspector.speedCurveShape_${s}`)}
          </button>
        ))}
      </div>
      <p className="text-[10.5px] leading-snug text-[var(--text-faint)]">
        {curve?.ok
          ? t('plugin.cut.inspector.speedCurveDuration').replace('{time}', `${(curve.duration).toFixed(2)}s`)
          : t('plugin.cut.inspector.speedCurveRange')}
      </p>
      {refusal ? <p className="text-[11px] text-[var(--danger)]" role="alert">{refusal}</p> : null}
      <button type="button" disabled={!curve?.ok || busy || working} onClick={apply} data-speed-curve-apply=""
        className="rounded-[6px] bg-[var(--accent)] px-3 py-1 text-[12px] font-medium text-[var(--accent-contrast)] disabled:opacity-40">
        {t('plugin.cut.inspector.speedCurveApply')}
      </button>
    </section>
  );
}
