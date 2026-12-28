/** Small, shared UI preferences kept under one key so panels remember their state across restarts. */
export type UiPrefs = {
  memoryOpen?: boolean;
  /** which way of working the window is in (editor-ui work-mode.ts keeps it here, beside the other preferences) */
  mode?: 'chat' | 'studio';
};

const KEY = 'bobbyfilm.ui.v1';

export function readUiPrefs(): UiPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as UiPrefs : {};
  } catch {
    return {};
  }
}

export function writeUiPrefs(patch: Partial<UiPrefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readUiPrefs(), ...patch }));
  } catch {
    /* preferences never block the UI */
  }
}
