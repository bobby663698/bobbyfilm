/**
 * Multi-file caption writes (CUT10): one file succeeding while another fails must roll back only the files that were
 * really written, and a rollback failure is reported together with the original error instead of being swallowed.
 * Undo/redo attempt every file so one bad file does not leave the other tracks in a half-finished state silently.
 */
export type CaptionFileChange = { src: string; before: string | null; after: string };
export type CaptionWriteResult = {
  written: string[];
  error: string | null;
  rollbackErrors: { src: string; error: string }[];
};

export const emptyVtt = (text: string | null) => text ?? 'WEBVTT\n';

/** Write `after` for every change in order; on the first failure, restore only files confirmed written. */
export async function writeCaptionBatch(
  changes: readonly CaptionFileChange[],
  put: (src: string, text: string) => Promise<string | null>,
): Promise<CaptionWriteResult> {
  const written: string[] = [];
  for (const f of changes) {
    const why = await put(f.src, f.after);
    if (!why) { written.push(f.src); continue; }
    const rollbackErrors: { src: string; error: string }[] = [];
    for (const src of written.slice().reverse()) {
      const change = changes.find((c) => c.src === src)!;
      try {
        const backWhy = await put(src, emptyVtt(change.before));
        if (backWhy) rollbackErrors.push({ src, error: backWhy });
      } catch (e) {
        rollbackErrors.push({ src, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { written, error: why, rollbackErrors };
  }
  return { written, error: null, rollbackErrors: [] };
}

/** Apply one side of a transaction to every file, reporting all failures rather than stopping at the first. */
export async function writeCaptionBatchAll(
  changes: readonly CaptionFileChange[],
  put: (src: string, text: string) => Promise<string | null>,
  side: 'before' | 'after' = 'after',
): Promise<string | null> {
  const errors: string[] = [];
  for (const f of changes) {
    try {
      const why = await put(f.src, emptyVtt(f[side]));
      if (why) errors.push(`${f.src}: ${why}`);
    } catch (e) {
      errors.push(`${f.src}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return errors.length ? errors.join('；') : null;
}
