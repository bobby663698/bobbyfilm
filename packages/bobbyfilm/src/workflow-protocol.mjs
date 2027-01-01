/** Wire format of reusable graphs. A terminal may receive edges but cannot feed another node. */
const kinds = Object.freeze({
  input: false, note: false, image: false, video: false,
  tts: false, sfx: false, music: false, cut: true,
});

/** @param {unknown} kind */
export const isWorkflowKind = kind => typeof kind === 'string' && Object.hasOwn(kinds, kind);
/** @param {string} kind */
export const isTerminal = kind => isWorkflowKind(kind) && kinds[/** @type {keyof typeof kinds} */ (kind)];
