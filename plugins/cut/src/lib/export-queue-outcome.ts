/** Per-target submission outcome: accepted items are already in the queue, failures stop the rest. */
export interface QueueOutcome {
  accepted: string[];
  failed: { id: string; error: string }[];
  untried: string[];
}

/**
 * Submit independent export targets one by one. Each accepted job is registered immediately through `onAccept`;
 * a failed submission stops the sequence so the remaining targets stay untried and can be retried alone.
 */
export async function queueEach<T, R>(
  items: readonly T[],
  idOf: (item: T) => string,
  attempt: (item: T) => Promise<R>,
  onAccept?: (id: string, result: R) => void,
): Promise<QueueOutcome> {
  const out: QueueOutcome = { accepted: [], failed: [], untried: [] };
  let stopped = false;
  for (const item of items) {
    const id = idOf(item);
    if (stopped) { out.untried.push(id); continue; }
    try {
      const result = await attempt(item);
      out.accepted.push(id);
      onAccept?.(id, result);
    } catch (e) {
      stopped = true;
      out.failed.push({ id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
