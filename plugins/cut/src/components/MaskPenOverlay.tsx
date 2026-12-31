import * as React from 'react';
import { useLanguage } from 'bobbyfilm/editor/react';
import { MAX_PEN_POINTS, penMask, type PenPoint } from '../lib/clip-mask';
import { penPointAt, type MaskSession } from '../lib/stage-mask';
import type { FrameGeometry } from './StageTransformFrame';
import { penWords } from './mask-pen-words';

/** The outline is a draft. Pointer cancellation never commits or changes the last good contour. */
export function MaskPenOverlay({ frame, pen }: {
  frame: FrameGeometry;
  pen: NonNullable<MaskSession['pen']>;
}) {
  const words = penWords[useLanguage()];
  const root = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{
    id: number; x: number; y: number; index: number; from: readonly PenPoint[];
  } | null>(null);
  const [live, setLive] = React.useState<readonly PenPoint[] | null>(null);
  const points = live ?? pen.points;
  const valid = points.length < 3 || Boolean(penMask(points));
  const color = valid ? '#63efc1' : '#ff756f';
  const toXY = (p: PenPoint) => [frame.w * p.x / 100, frame.h * p.y / 100].join(',');
  const at = (event: React.PointerEvent) => {
    const bounds = root.current!.getBoundingClientRect();
    return penPointAt(frame, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
  };
  const reset = () => { drag.current = null; setLive(null); };
  React.useEffect(reset, [pen.points]);
  const moved = (event: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId || d.from !== pen.points) return null;
    if (Math.hypot(event.clientX - d.x, event.clientY - d.y) < 3) return null;
    const point = at(event);
    return d.from.map((p,i) => i === d.index ? point : p);
  };

  return (
    <div ref={root} className="pointer-events-none absolute left-0 top-0 z-[6]">
      <svg
        data-mask-pen-stage=""
        className="pointer-events-auto absolute cursor-crosshair touch-none overflow-visible"
        aria-label={words.draw}
        width={frame.w} height={frame.h}
        style={{ left: frame.cx - frame.w / 2, top: frame.cy - frame.h / 2, transform: 'rotate(' + frame.r + 'deg)' }}
        onPointerDown={(e) => {
          e.preventDefault(); e.stopPropagation();
          if (e.button !== 0 || drag.current || !e.isPrimary) return;
          const node = (e.target as Element).closest('[data-mask-vertex]');
          if (!node && pen.points.length >= MAX_PEN_POINTS) return;
          drag.current = {
            id:e.pointerId, x:e.clientX, y:e.clientY, index:node ? Number(node.getAttribute('data-mask-vertex')) : -1, from:pen.points,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (drag.current?.id === e.pointerId && drag.current.index >= 0) setLive(moved(e));
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const adjusted = moved(e);
          reset();
          if (d.from !== pen.points) return;
          if (d.index < 0) pen.change([...pen.points, at(e)]);
          else if (adjusted) pen.change(adjusted);
          else if (d.index === 0 && pen.points.length >= 3) pen.finish();
        }}
        onPointerCancel={reset}
        onLostPointerCapture={reset}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <title>{words.hint}</title>
        <rect width="100%" height="100%" fill="transparent" stroke="#ffffff90" strokeDasharray="4 4" />
        {points.length > 1 ? <g pointerEvents="none">
          <polyline points={points.map(toXY).join(' ')} fill={color} fillOpacity={0.12} stroke="#15191e" strokeWidth={3} />
          <polyline points={points.map(toXY).join(' ')} fill="none" stroke={color} strokeWidth={1.5} />
          {points.length >= 3 ? <polyline points={toXY(points.at(-1)!) + ' ' + toXY(points[0]!)}
            fill="none" strokeDasharray="4 3" stroke={color} strokeWidth={2} /> : null}
        </g> : null}
        {points.map((p,i) => (
          <g key={i} transform={'translate(' + toXY(p) + ')'} data-mask-vertex={i} className="cursor-grab">
            <circle r={9} fill="transparent" />
            <circle r={i === 0 ? 5 : 4} fill={i === 0 ? color : '#fff'} stroke="#141b21" strokeWidth={1.5} />
          </g>
        ))}
      </svg>
    </div>
  );
}
