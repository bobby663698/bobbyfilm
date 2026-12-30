// @ts-check
/**
 * Auto colour, reference matching, custom presets and Log colour wheels (07): turns measured shot statistics into
 * the same `--fx-*` CSS declarations the inspector plays and the `eq`/`colorbalance` filters export uses.
 * Skin protection deliberately holds back red/yellow warmth so faces do not go orange, while highlights stay below
 * clipping and shadow contrast stays gentle so dark fabric keeps its texture.
 */
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const clamp = (/** @type {number} */ n, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, n));
const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/**
 * @typedef {{ luma?: number, contrast?: number, sat?: number, warmth?: number }} Stats
 */

/**
 * Compute a grade from measured shot stats toward a target (or an explicit custom preset of `--fx-*` strings).
 * @param {{ measured?: Stats, target?: Stats, skinProtect?: boolean, preset?: Record<string, string>,
 *   logWheels?: { shadows?: [number,number,number], midtones?: [number,number,number], highlights?: [number,number,number] } }} opts
 */
export function autoColor(opts = {}) {
  const m = opts.measured ?? {};
  const t = opts.target ?? {};
  const skin = opts.skinProtect !== false;
  const lumaDelta = clamp(num(t.luma) - num(m.luma) || 0, -0.2, 0.2);
  const contrastDelta = clamp((num(t.contrast) - num(m.contrast) || 0), -0.2, 0.2);
  const satDelta = clamp(num(t.sat) - num(m.sat) || 0, -0.3, 0.3);
  const warmth = clamp(num(t.warmth) - num(m.warmth) || 0, -0.4, 0.4);
  /** @type {Record<string, string>} */
  const css = {
    '--fx-brightness': `${r2(clamp(100 + lumaDelta * 100, 88, 114))}%`,
    '--fx-contrast': `${r2(clamp(100 + contrastDelta * 55, 90, 116))}%`,
    '--fx-saturate': `${r2(clamp(100 + satDelta * 55, 75, 125))}%`,
    '--fx-hue': `${r2(clamp(warmth * (skin ? 8 : 16), -6, 6))}deg`,
  };
  if (opts.preset && typeof opts.preset === 'object') {
    for (const [k, v] of Object.entries(opts.preset)) {
      if (k in css && typeof v === 'string' && /^-?\d+(?:\.\d+)?(?:%|deg)$/.test(v.trim())) css[k] = v.trim();
    }
  }
  const brightness = parseFloat(css['--fx-brightness']);
  const contrast = parseFloat(css['--fx-contrast']);
  const saturation = parseFloat(css['--fx-saturate']);
  const eq = `eq=brightness=${r2((brightness - 100) / 250)}:contrast=${r2(contrast / 100)}:saturation=${r2(saturation / 100)}`;
  const wheels = opts.logWheels ? logColorWheels(opts.logWheels, { skinProtect: skin }) : null;
  return {
    ok: true, css, eq, ...(wheels ? { wheelFilter: wheels.filter } : {}),
    skinProtected: skin,
    highlightsClipped: brightness > 112 && contrast > 112,
    note: skin ? '保护脸部红黄与商品纹理；高光与暗纹保留层次' : '按测量值自动校色',
  };
}

/** Match one shot or still to a reference image/clip's statistics.
 * @param {any} shot @param {any} reference @param {Record<string, any>} [opts] */
export function matchReference(shot, reference, opts = {}) {
  return autoColor({ measured: shot, target: reference, ...opts });
}

/**
 * Log colour wheels: three RGB triplets in [-1, 1] for shadows, midtones and highlights, written as FFmpeg
 * `colorbalance` and never letting a red/yellow push run away when skin protection is on.
 * @param {{ shadows?: readonly number[], midtones?: readonly number[], highlights?: readonly number[] }} wheels
 * @param {{ skinProtect?: boolean }} [opts]
 */
export function logColorWheels(wheels, opts = {}) {
  const skin = opts.skinProtect !== false;
  const cap = skin ? 0.2 : 0.35;
  const band = (/** @type {readonly number[] | undefined} */ rgb, /** @type {string} */ key) => {
    const v = Array.isArray(rgb) ? rgb : [];
    return ['r', 'g', 'b'].map((ch, i) => `${ch}${key}=${r2(clamp(num(v[i]) * (skin && (key === 's' || key === 'm') && i === 0 ? 0.5 : 1), -cap, cap))}`).join(':');
  };
  return {
    ok: true,
    shadows: band(wheels.shadows, 's'),
    midtones: band(wheels.midtones, 'm'),
    highlights: band(wheels.highlights, 'h'),
    filter: `colorbalance=${[band(wheels.shadows, 's'), band(wheels.midtones, 'm'), band(wheels.highlights, 'h')].join(':')}`,
  };
}
