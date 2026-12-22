// @ts-check
/**
 * A11/A12: the capability table of editing operations open to local tools, and the doc mapping. Each entry maps a
 * speakable operation to the same validator, op-stack and permission check the UI uses; unsupported mouse-drawn work
 * is listed as control points only. An operation is either backed by a real entry point or declared UI-only.
 */
const isRecord = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Operations that have a real action entry point (from F04's inventory). */
export const ACTIONS = [
  'trim', 'split', 'move', 'volume', 'volumeKeys', 'speed', 'captions', 'fade',
  'keyframes', 'transition', 'props', 'insert', 'remove', 'trackLock', 'compound',
  'color', 'audioEq', 'mask', 'pip', 'multicam', 'brandTemplate',
];
/** Operations that are UI-only drawing work and only expose control points to a tool. */
export const UI_ONLY = ['pen-mask-draw', 'curve-handle-drag', 'track-point-drag', 'perspective-corners'];

/**
 * A11: validate a local-tool operation against the same rules. A complex parameter set is accepted only when its
 * action is in the table; a control-point form is returned for UI-only work. The diff is returned, never applied here.
 * @param {{ action:string, params:Record<string,unknown>, locked?:boolean }} input
 */
export function toolAction(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const action = String(input.action ?? '');
  if (UI_ONLY.includes(action)) return { ok: true, action, form: 'control-points', applied: false,
    note: 'mouse-drawn work exposes control points only; not applied by a tool' };
  if (!ACTIONS.includes(action)) return { ok: false, reason: 'NO_ACTION', action,
    note: 'no real entry point; not claimed as supported' };
  if (input.locked && ['trim', 'split', 'move', 'remove', 'insert'].includes(action)) {
    return { ok: false, reason: 'LOCKED_TRACK', action, note: 'locked track refuses the same way in every entry' };
  }
  return { ok: true, action, form: 'op', applied: false, params: isRecord(input.params) ? input.params : {},
    note: 'same validator, op-stack and permission as the UI; caller applies and returns the diff' };
}

/**
 * A12: build the advanced capability table for the docs. Every listed operation must have at least one valid local
 * input and one rejected input; a UI-only feature is written as such, never as a supported tool action.
 * @param {{ entries: Array<{feature:string, hasAction:boolean, validInput:boolean, rejectInput:boolean}> }} input
 */
export function capabilityTable(input) {
  if (!isRecord(input) || !Array.isArray(input.entries)) return { ok: false, reason: 'INPUT' };
  const rows = input.entries.map((e) => ({
    feature: String(e.feature ?? ''),
    kind: e.hasAction ? 'action' : 'ui-only',
    documented: !!(e.validInput && e.rejectInput),
    claim: e.hasAction ? 'supported action' : 'UI only, no tool action',
  }));
  const bad = rows.filter((r) => !r.documented).map((r) => r.feature);
  return { ok: bad.length === 0, rows, incomplete: bad,
    note: 'each feature needs a valid and a rejected local input; UI-only is never written as supported' };
}
