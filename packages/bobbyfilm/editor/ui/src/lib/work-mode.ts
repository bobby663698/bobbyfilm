/**
 * Which way of working the window is in, chosen at the top of the sidebar:
 *
 *   `chat`    the conversation is the workspace: the app's chat fills it, the editor keeps the project it has open
 *             underneath (hidden, not taken down), so a pause in the cut and a question in the chat leave the project,
 *             its revision, the playhead, the selection and unsaved edits as they were.
 *   `studio`  the editor is the workspace: its workbench (审片, 精剪, 导出…) fills it; the chat's column is put away.
 *
 * Kept with the other interface preferences in this browser, under `bobbyfilm.ui.v1` (`mode`), so the next launch
 * opens the same way and the other preferences there (`memoryOpen`, …) stay as they are. An older version kept it in
 * `bobbyfilm.workMode.v1` alone: that is read once, moved into `bobbyfilm.ui.v1` and left behind. Anything unreadable
 * is `studio`, as it was before the choice existed.
 */
import * as React from 'react';

export type WorkMode = 'chat' | 'studio';

/** Where the mode is kept now: the shared interface preferences (ui-prefs.ts), its `mode` field. */
export const UI_PREFS_KEY = 'bobbyfilm.ui.v1';
/** Where it was kept alone before: read once, then moved into UI_PREFS_KEY. */
export const WORK_MODE_KEY = 'bobbyfilm.workMode.v1';

/** `value` as a work mode; null when it names none. */
export function parseWorkMode(value: unknown): WorkMode | null {
  return value === 'chat' || value === 'studio' ? value : null;
}

type PrefsStorage = Partial<Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>> | null | undefined;

function readPrefs(storage: PrefsStorage): Record<string, unknown> {
  try {
    const raw = storage?.getItem?.(UI_PREFS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function saveMode(storage: PrefsStorage, mode: WorkMode, prefs = readPrefs(storage)): void {
  try {
    storage?.setItem?.(UI_PREFS_KEY, JSON.stringify({ ...prefs, mode }));
    storage?.removeItem?.(WORK_MODE_KEY);
  } catch { /* kept for this window only */ }
}

export function readWorkMode(storage: PrefsStorage = globalThis.localStorage): WorkMode {
  const prefs = readPrefs(storage);
  const kept = parseWorkMode(prefs.mode);
  if (kept) return kept;
  let legacy: WorkMode | null = null;
  try {
    legacy = parseWorkMode(storage?.getItem?.(WORK_MODE_KEY));
  } catch { /* unreadable */ }
  if (legacy) {
    saveMode(storage, legacy, prefs);
    return legacy;
  }
  return 'studio';
}

export function writeWorkMode(mode: WorkMode, storage: PrefsStorage = globalThis.localStorage): void {
  saveMode(storage, mode);
}

let current: WorkMode | null = null;
const listeners = new Set<() => void>();

function now(): WorkMode {
  if (current === null) current = readWorkMode();
  return current;
}

/** The mode kept (read once from the browser, then this window's). */
export function getWorkMode(): WorkMode {
  return now();
}

/** Choose the mode: kept for the next launch and told to every subscriber at once. */
export function setWorkMode(mode: WorkMode): void {
  const next = parseWorkMode(mode);
  if (!next || next === now()) return;
  current = next;
  writeWorkMode(next);
  for (const listener of listeners) listener();
}

/** The mode as React state: `[mode, setMode]`. */
export function useWorkMode(): [WorkMode, (mode: WorkMode) => void] {
  const mode = React.useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    now,
    () => 'studio' as const,
  );
  return [mode, setWorkMode];
}

/** The mode `bobbyfilm.ui.v1` says now, from its text as another window wrote it; null when it names none. */
function modeOfPrefsText(raw: string | null): WorkMode | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parseWorkMode((parsed as Record<string, unknown>).mode)
      : null;
  } catch {
    return null;
  }
}

/** Another window of the same app chose another mode: follow it. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    let next: WorkMode | null = null;
    if (event.key === UI_PREFS_KEY) next = modeOfPrefsText(event.newValue);
    else if (event.key === WORK_MODE_KEY) next = parseWorkMode(event.newValue);
    if (!next || next === now()) return;
    current = next;
    for (const listener of listeners) listener();
  });
}
