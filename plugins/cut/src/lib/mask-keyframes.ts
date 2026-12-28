/**
 * Mask keyframe authoring, stored on the clip or layer element (batch 3 · 08).
 *
 * The payload of `data-mask-keyframes` is `{ keys: [{ t, maskImage, maskComposite? }] }` in film seconds. Each key
 * holds the CSS produced by `maskCss` from the same `Mask` the inspector edits, so the browser evaluates the same
 * shape the person saw. The injected film runtime (`plugins/film/server/mask-keyframe-runtime.js`) interpolates the
 * numeric gradient stops on every frame in preview and export; a topology change holds the previous shape instead of
 * jumping. The mask's own keyframes are plain text on the element: saved with the project, undoable with any edit.
 */
import { maskCss, maskOf, type Mask, type MaskBox } from './clip-mask.ts';
import { maskAtTime, trackMask, type MaskKeyframe, type TrackSample } from './mask-tracking.ts';

export const MASK_KEYFRAMES_ATTR = 'data-mask-keyframes';
export interface MaskCssKey {
  /** Film seconds. */
  t: number;
  maskImage: string;
  maskComposite?: string;
}
export interface MaskKeyframePayload { keys: MaskCssKey[] }
export interface KeyframeElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  style?: { getPropertyValue(name: string): string };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Read the saved keyframes of an element (empty when none or malformed). */
export function readMaskKeyframes(el: KeyframeElement | null | undefined): MaskCssKey[] {
  if (!el) return [];
  try {
    const raw = JSON.parse(el.getAttribute(MASK_KEYFRAMES_ATTR) || '{}');
    if (!isRecord(raw) || !Array.isArray(raw.keys)) return [];
    return raw.keys
      .filter((k): k is Record<string, unknown> => isRecord(k) && typeof k.t === 'number' && Number.isFinite(k.t) && typeof k.maskImage === 'string')
      .map((k) => ({ t: r3(k.t as number), maskImage: k.maskImage as string, ...(typeof k.maskComposite === 'string' ? { maskComposite: k.maskComposite } : {}) }))
      .sort((a, b) => a.t - b.t);
  } catch { return []; }
}

/** Write the keyframes back to the element; an empty list removes the attribute. */
export function writeMaskKeyframes(el: KeyframeElement, keys: readonly MaskCssKey[]): MaskCssKey[] {
  const sorted = keys.slice().sort((a, b) => a.t - b.t).map((k) => ({ ...k, t: r3(k.t) }));
  if (!sorted.length) el.removeAttribute(MASK_KEYFRAMES_ATTR);
  else el.setAttribute(MASK_KEYFRAMES_ATTR, JSON.stringify({ keys: sorted }));
  return sorted;
}

/** Render one `Mask` into a keyframe CSS entry at film time `t`. */
export function maskCssKey(t: number, mask: Mask, box?: MaskBox | null): MaskCssKey | null {
  const css = maskCss(() => '', mask, box);
  if (!css) return null;
  const image = css['mask-image'];
  if (!image) return null;
  return { t: r3(t), maskImage: image, ...(css['mask-composite'] ? { maskComposite: css['mask-composite'] } : {}) };
}

/** Add or replace a keyframe at `t` (within `tol` seconds); returns the updated sorted list. */
export function putMaskKeyframe(el: KeyframeElement, t: number, mask: Mask, box?: MaskBox | null, tol = 0.03): MaskCssKey[] {
  const key = maskCssKey(t, mask, box);
  if (!key) return readMaskKeyframes(el);
  const keys = readMaskKeyframes(el).filter((k) => Math.abs(k.t - key.t) > tol);
  return writeMaskKeyframes(el, [...keys, key]);
}

/** Remove the keyframe nearest `t` within `tol` seconds; never removes the only keyframe silently. */
export function removeMaskKeyframe(el: KeyframeElement, t: number, tol = 0.03): MaskCssKey[] {
  const keys = readMaskKeyframes(el);
  if (keys.length <= 1) return keys;
  let best = -1, dist = Infinity;
  keys.forEach((k, i) => { const d = Math.abs(k.t - t); if (d <= tol && d < dist) { best = i; dist = d; } });
  if (best < 0) return keys;
  return writeMaskKeyframes(el, keys.filter((_, i) => i !== best));
}

/** Interpolate the `Mask` of a keyframe list at film time `t` using the same math as the inspector's keyframes. */
export function maskAtCssKey(base: Mask, keys: readonly MaskCssKey[], t: number, box?: MaskBox | null): Mask {
  const parsed: MaskKeyframe[] = keys.map((k) => {
    const m = maskOf(k.maskImage, k.maskComposite, box);
    return { t: k.t, mask: m && m !== null ? m : base };
  });
  return maskAtTime(base, parsed, t);
}

/** Build keyframes from tracked sample boxes, keeping the manual offset on top. */
export function maskKeyframesFromTrack(base: Mask, samples: readonly TrackSample[], box?: MaskBox | null, opts?: { alpha?: number, offset?: { x: number, y: number }, minConfidence?: number }): MaskCssKey[] {
  const keys: MaskCssKey[] = [];
  for (const k of trackMask(base, samples, opts)) {
    const css = maskCssKey(k.t, { ...base, ...k.mask }, box);
    if (css) keys.push(css);
  }
  return keys;
}

/**
 * Update a clip's `attrs` when the inspector writes a mask at film time `t`. Returns the new attrs object, or null
 * when nothing changed. Removing the mask clears the whole keyframe payload so the runtime stops applying it.
 */
export function maskKeyframeAttrs(
  attrs: Record<string, string> | undefined,
  t: number,
  maskImage: string | null | undefined,
  maskComposite: string | null | undefined,
): Record<string, string> | null {
  if (!maskImage) {
    if (!attrs?.[MASK_KEYFRAMES_ATTR]) return null;
    const next = { ...attrs };
    delete next[MASK_KEYFRAMES_ATTR];
    return next;
  }
  const next = { ...(attrs ?? {}) };
  let changed = false;
  const el: KeyframeElement = {
    getAttribute: (name) => next[name] ?? null,
    setAttribute: (name, value) => { if (next[name] !== value) { next[name] = value; changed = true; } },
    removeAttribute: (name) => { if (name in next) { delete next[name]; changed = true; } },
  };
  const keys = readMaskKeyframes(el).filter((k) => Math.abs(k.t - t) > 0.03);
  writeMaskKeyframes(el, [...keys, { t: Math.round(t * 1000) / 1000, maskImage, ...(maskComposite ? { maskComposite } : {}) }]);
  return changed ? next : null;
}
