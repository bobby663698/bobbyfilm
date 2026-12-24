/** Save a publish draft to browser storage; report failure instead of silently marking the draft saved (DS27). */
export function saveDraftToStorage(key: string, draft: unknown, storage: Pick<Storage, 'setItem'>): boolean {
  try { storage.setItem(key, JSON.stringify(draft)); return true; } catch { return false; }
}
