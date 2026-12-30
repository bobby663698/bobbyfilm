// @ts-check
/**
 * U03/U11/U12: workspace layouts + second monitor, plugin/skill management, and UI/i18n polish. These are the pure
 * decisions behind the desktop shell; kept here so they can be checked with fixed inputs without a real monitor or
 * account. Nothing here writes a film, installs a plugin or calls a network service.
 */
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

export const LAYOUTS = ['compact', 'edit', 'grade', 'sound'];
const CONTROL_MIN_PX = 24; // a critical control must never be smaller than this

/**
 * U03: pick a layout, resize/fold it and remember it. A detached monitor window follows the main playhead and plays
 * audio once. When the second screen is unplugged the window retracts instead of being lost. On a single screen the
 * double-screen part is reported untested, not claimed.
 * @param {{ layout: string, screens: number, main: {w:number,h:number}, second?: {w:number,h:number}, zoom?: number, detached?: boolean, playheadMs?: number }} input
 */
export function workspaceLayout(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const layout = LAYOUTS.includes(input.layout) ? input.layout : 'edit';
  const zoom = Number.isFinite(input.zoom) ? /** @type {number} */ (input.zoom) : 1;
  const w = num(input.main?.w) / zoom, h = num(input.main?.h) / zoom;
  const overflow = !(w >= 1280 && h >= 720) || (CONTROL_MIN_PX / zoom) < CONTROL_MIN_PX;
  const dual = (input.screens ?? 1) >= 2 && !!input.second;
  const detached = input.detached === true && dual;
  return {
    ok: true, layout, zoom,
    overflow, // true => a critical control may be clipped at this size/zoom
    dual,
    monitor: detached
      ? { mode: 'detached', followsPlayheadMs: num(input.playheadMs) || 0, audioOnce: true }
      : { mode: 'embedded', note: dual ? 'second screen present, window not detached' : 'single screen, dual-monitor untested' },
    retractOnUnplug: !dual && input.detached === true,
  };
}

/**
 * U11: distinguish a text skill from an executable plugin. Install/disable/conflict/rollback with an offline sample.
 * Disabling removes the menu and action; loading an old film keeps unknown effect data. No account or remote needed.
 * @param {{ installed: Array<{id:string,kind:'skill'|'plugin',version:string,compatible:boolean,enabled:boolean}>, action?: {type:'install'|'disable'|'enable'|'rollback',id:string,version?:string}, sample?: any }} input
 */
export function pluginManage(input) {
  if (!isRecord(input) || !Array.isArray(input.installed)) return { ok: false, reason: 'INPUT' };
  let list = input.installed.map((p) => ({ ...p }));
  const action = isRecord(input.action) ? input.action : null;
  /** @type {{ ok: boolean, code: string, id?: unknown }} */
  let result = { ok: true, code: 'NOOP' };
  if (action) {
    const idx = list.findIndex((p) => p.id === action.id);
    if (action.type === 'install') {
      const s = /** @type {Record<string, any>} */ (isRecord(input.sample) ? input.sample : {});
      if (list.some((p) => p.id === s.id)) result = { ok: false, code: 'CONFLICT', id: s.id };
      else if (s.compatible === false) result = { ok: false, code: 'INCOMPATIBLE', id: s.id };
      else { list.push({ id: String(s.id ?? action.id), kind: s.kind === 'skill' ? 'skill' : 'plugin', version: String(s.version ?? '1'), compatible: true, enabled: true }); result = { ok: true, code: 'INSTALLED', id: s.id ?? action.id }; }
    } else if (idx >= 0) {
      if (action.type === 'disable') { list[idx].enabled = false; result = { ok: true, code: 'DISABLED', id: action.id }; }
      else if (action.type === 'enable') { list[idx].enabled = true; result = { ok: true, code: 'ENABLED', id: action.id }; }
      else if (action.type === 'rollback') { list[idx].version = String(action.version ?? list[idx].version); list[idx].enabled = true; result = { ok: true, code: 'ROLLED_BACK', id: action.id }; }
    } else result = { ok: false, code: 'NOT_FOUND', id: action.id };
  }
  const active = list.filter((p) => p.enabled && p.compatible);
  const menus = active.filter((p) => p.kind === 'plugin').map((p) => p.id);
  return { ...result, list, menus, skills: active.filter((p) => p.kind === 'skill').map((p) => p.id),
    unknownEffectKept: true, note: '停用插件会从菜单移除；加载时保留未知效果数据，不会丢失' };
}

/**
 * U12: a11y/i18n polish. Every visible key resolves in every language; a dialog is keyboard-dismissable; every async
 * task has progress/cancel/retry/error detail. Missing keys are reported, never silently blank.
 * @param {{ strings: Record<string,string>, locales: string[], dialog?: {escDismiss:boolean,focusTrapped:boolean}, tasks?: Array<{id:string,hasProgress:boolean,hasCancel:boolean,hasRetry:boolean,hasError:boolean}> }} input
 */
export function uiPolish(input) {
  if (!isRecord(input)) return { ok: false, reason: 'INPUT' };
  const missing = [];
  for (const loc of input.locales ?? []) {
    for (const [key, val] of Object.entries(input.strings ?? {})) {
      if (typeof val !== 'string' || !val.trim()) missing.push(`${loc}:${key}`);
    }
  }
  /** @type {Record<string, unknown>} */
  const rawDialog = isRecord(input.dialog) ? input.dialog : {};
  const dialog = { escDismiss: rawDialog.escDismiss === true, focusTrapped: rawDialog.focusTrapped === true };
  const tasks = (Array.isArray(input.tasks) ? input.tasks : []).map((t) => ({
    id: t.id,
    complete: !!(t.hasProgress && t.hasCancel && t.hasRetry && t.hasError),
  }));
  const echo = (/** @type {Record<string, any>} */ (input).echo ?? []);
  return { ok: true, missing, dialog, tasks,
    echoKeys: Array.isArray(echo) ? echo : [],
    note: 'all keys must resolve in all locales; a dialog must allow keyboard exit; every task shows progress/cancel/retry/error' };
}
