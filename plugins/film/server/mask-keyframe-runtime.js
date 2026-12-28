/*
 * Mask keyframes at preview and export time (batch 3 · 08).
 *
 * A clip or layer can carry `data-mask-keyframes` with a JSON payload:
 *   { keys: [ { t: <film seconds>, maskImage: <css>, maskComposite?: <css> }, ... ] }
 * The editor writes a precomputed CSS string for each keyframe using the same maskCss() as the inspector, so the
 * browser draws the same shape it edited. This runtime runs on every frame() of the timeline page (both the live
 * preview and the export's exact host) and interpolates the numeric stops of two structurally identical mask CSS
 * strings. When the topology differs (e.g. a different shape), it holds the previous shape instead of jumping.
 */
(() => {
  const ATTR = 'data-mask-keyframes';
  const TOKEN = /#[0-9a-fA-F]{3,8}|-?\d*\.?\d+(?:e[+-]?\d+)?/gi;

  /** Split a CSS string into alternating non-token text and number/hex tokens (hex colours stay intact). */
  const parts = (s) => {
    const str = String(s || '');
    const out = [];
    const re = new RegExp(TOKEN.source, 'gi');
    let last = 0, m;
    while ((m = re.exec(str))) {
      out.push(m.index > last ? str.slice(last, m.index) : '');
      out.push(m[0]);
      last = re.lastIndex;
    }
    if (last < str.length) out.push(str.slice(last));
    return out;
  };

  /** Interpolate two mask CSS strings when their structure matches; otherwise hold the nearer one, never jump. */
  const interpolateCss = (a, b, u) => {
    if (a === b) return a;
    if (!a) return b;
    if (!b) return a;
    const x = parts(a), y = parts(b);
    if (x.length !== y.length) return u < 0.5 ? a : b;
    for (let i = 0; i < x.length; i += 2) if (x[i] !== y[i]) return u < 0.5 ? a : b;
    let k = 0;
    return x.map((piece, i) => {
      if (i % 2 === 0) return piece;
      const from = Number(piece), to = Number(y[i]);
      if (!Number.isFinite(from) || !Number.isFinite(to)) return piece;
      k++;
      return String(Math.round((from + (to - from) * u) * 10000) / 10000);
    }).join('');
  };

  /** Read and cache the keyframes of every element in the film page (including nested page clips). */
  const entries = () => {
    const roots = [document, ...Array.from(document.querySelectorAll('iframe')).map((f) => {
      try { return f.contentDocument; } catch { return null; }
    }).filter(Boolean)];
    /** @type {Array<{ el: any, keys: any[] }>} */
    const out = [];
    for (const root of roots) {
      for (const el of Array.from(root.querySelectorAll(`[${ATTR}]`))) {
        try {
          const doc = JSON.parse(el.getAttribute(ATTR) || '{}');
          const keys = Array.isArray(doc.keys) ? doc.keys.filter((k) => Number.isFinite(Number(k?.t)) && typeof k.maskImage === 'string').map((k) => ({ t: Number(k.t), maskImage: k.maskImage, maskComposite: typeof k.maskComposite === 'string' ? k.maskComposite : undefined })) : [];
          if (keys.length) { keys.sort((a, b) => a.t - b.t); out.push({ el, keys }); }
        } catch { /* malformed payload: leave the element's own style alone */ }
      }
    }
    return out;
  };

  /** Apply the mask CSS interpolated at film time `t` to every keyframed element. */
  const applyAt = (t, list = entries()) => {
    const now = Number(t);
    if (!Number.isFinite(now)) return 0;
    let touched = 0;
    for (const { el, keys } of list) {
      const before = [...keys].reverse().find((k) => k.t <= now) ?? keys[0];
      const after = keys.find((k) => k.t > now) ?? null;
      const u = before && after ? Math.min(1, Math.max(0, (now - before.t) / Math.max(1e-6, after.t - before.t))) : 0;
      const image = before && after ? interpolateCss(before.maskImage, after.maskImage, u) : before?.maskImage || '';
      const composite = before && after ? (u < 0.5 ? before.maskComposite : after.maskComposite) : before?.maskComposite;
      if (image) el.style.setProperty('mask-image', image, 'important');
      if (composite !== undefined) el.style.setProperty('mask-composite', composite, 'important');
      touched++;
    }
    return touched;
  };

  globalThis.bobbyfilmMaskKeyframe = { ATTR, interpolateCss, entries, applyAt };
  globalThis.bobbyfilmMaskKeys = (t) => applyAt(t);
})();
