/**
 * Which way of working the window is in, chosen at the top of the sidebar:
 *
 *   `chat`    the conversation is the workspace: the app's chat fills it, the editor keeps the project it has open
 *             underneath (hidden, not taken down), so a pause in the cut and a question in the chat leave the project,
 *             its revision, the playhead, the selection and unsaved edits as they were.
 *   `studio`  the editor is the workspace: its workbench (审片, 精剪, 导出…) fills it; the chat's column is put away.
 *
 * Kept in this browser (`bobbyfilm.workMode.v1`) so the next launch opens the same way. Anything unreadable is
 * `studio`, as it was before the choice existed.
 */
import * as React from 'react';

export type WorkMode = 'chat' | 'studio';

export const WORK_MODE_KEY = 'bobbyfilm.workMode.v1';

/** `value` as a work mode; null when it names none. */
export function parseWorkMode(value: unknown): WorkMode | null {
  return value === 'chat' || value === 'studio' ? value : null;
}

export function readWorkMode(storage: Pick<Storage, 'getItem'> | null | undefined = globalThis.localStorage): WorkMode {
  try {
    return parseWorkMode(storage?.getItem(WORK_MODE_KEY)) ?? 'studio';
  } catch {
    return 'studio';
  }
}

export function writeWorkMode(mode: WorkMode, storage: Pick<Storage, 'setItem'> | null | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(WORK_MODE_KEY, mode);
  } catch { /* kept for this window only */ }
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

/** Another window of the same app chose another mode: follow it. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== WORK_MODE_KEY) return;
    const next = parseWorkMode(event.newValue);
    if (!next || next === now()) return;
    current = next;
    for (const listener of listeners) listener();
  });
}
