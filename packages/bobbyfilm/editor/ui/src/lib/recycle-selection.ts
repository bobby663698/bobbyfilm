/**
 * The Recycle Bin's display order and its selection are one and the same list, keyed by stable recycled ids.
 * Sorting or filtering must never make Shift-range select an item the person does not see on screen.
 */
export interface RecycledRow {
  id: string;
  name: string;
  at: string;
  size: number;
}

export type RecycleOrder = 'deleted' | 'name' | 'size';

const timeOf = (item: RecycledRow) => {
  const ms = new Date(item.at).getTime();
  return Number.isFinite(ms) ? ms : 0;
};

/** A fresh sorted copy: the same list is rendered and used to resolve Shift ranges. */
export function sortRecycled<T extends RecycledRow>(items: readonly T[], order: RecycleOrder): T[] {
  const copy = [...items];
  if (order === 'name') return copy.sort((a, b) => a.name.localeCompare(b.name));
  if (order === 'size') return copy.sort((a, b) => b.size - a.size);
  return copy.sort((a, b) => timeOf(b) - timeOf(a));
}

/** The ids from the anchor to the clicked row, inclusive, in the displayed order. */
export function shiftRange(shown: readonly RecycledRow[], anchorId: string | null, targetId: string): string[] {
  const a = anchorId ? shown.findIndex((item) => item.id === anchorId) : -1;
  const b = shown.findIndex((item) => item.id === targetId);
  if (a < 0 || b < 0) return [targetId];
  return shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((item) => item.id);
}

/** Drop ids that are no longer visible after a search or a reload. */
export function reconcilePicked(shown: readonly RecycledRow[], picked: readonly string[]): string[] {
  const visible = new Set(shown.map((item) => item.id));
  return picked.filter((id) => visible.has(id));
}
