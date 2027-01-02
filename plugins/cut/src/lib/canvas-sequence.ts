/** Plan the entire transfer against one snapshot. Appending a board never uses the current playhead,
 * magnet, or selected overwrite target. The editor submits all inserts as one revision-checked undo step. */
import { assetRunInsert, type Op, type StageSize, type TimelineTrack } from '@bobbyfilm/film/page';
import type { ProjectFile } from 'bobbyfilm/editor';

type File = Pick<ProjectFile, 'kind' | 'path' | 'link' | 'durationMs' | 'w' | 'h' | 'endless' | 'reflows'>;
type Result = { ops: Op[] } | { error: 'not-clip' | 'pending' | 'locked' | 'hidden' | 'muted' };

export function canvasSequence(files: readonly File[], tracks: readonly TimelineTrack[], stage?: StageSize | null,
  ranges?: readonly ({ start: number; end: number } | null)[]): Result {
  if (ranges && ranges.length !== files.length) return { error: 'not-clip' };
  // Validate before splitting by lane. A stale trim must never silently become the full source.
  const clips: (File & { range?: { inMs: number; outMs: number } })[] = [];
  for (const [i, file] of files.entries()) {
    const trim = ranges?.[i];
    if (!ranges || trim === null) { clips.push(file); continue; }
    if (!trim || file.kind !== 'video' || file.endless || !Number.isFinite(trim.start) ||
        !Number.isFinite(trim.end) || trim.start < 0) return { error: 'not-clip' };
    if (!file.durationMs || !Number.isFinite(file.durationMs)) return { error: 'pending' };
    const inMs = Math.round(trim.start * 1000);
    const outMs = Math.round(trim.end * 1000);
    if (outMs <= inMs || outMs > Math.round(file.durationMs)) return { error: 'not-clip' };
    clips.push({ ...file, range: { inMs, outMs } });
  }
  if (!files.length || files.some(f => f.kind === 'other' || f.link?.missing)) return { error: 'not-clip' };
  if (tracks.some(t => t.incomplete)) return { error: 'pending' };
  const real = tracks.filter(t => t.docIndex != null && t.docIndex >= 0);
  // Match timeline-layout's main-track rule even if its lowest visible row is text or captions.
  const pictures = real.filter(t => t.role !== 'audio' && !t.captions && !t.text).sort((a,b) => b.docIndex! - a.docIndex!);
  const audio = real.find(t => t.role === 'audio' && !t.locked && !t.captions && !t.text && !t.muted && !t.hidden);
  const bottom = Math.max(-1, ...real.map(t => t.docIndex!)) + 1;
  const at = real.reduce((end, t) => t.blocks.reduce((n, clip) => Math.max(n, clip.endMs), end), 0);
  const ops: Op[] = [];
  // Add sound first. If a visual track has to open at the top it shifts the sound rows down with their inserts.
  for (const sound of [true, false]) {
    const group = clips.filter(f => (f.kind === 'audio') === sound);
    if (!group.length) continue;
    const row = sound ? audio : pictures[0];
    if (row && real.some(t => t.docIndex === row.docIndex && t.locked)) return { error: 'locked' };
    if (row?.hidden) return { error: 'hidden' };
    if (row?.muted && group.some(f => f.kind !== 'image')) return { error: 'muted' };
    // Do not guess where the next clip starts while the previous file is still being probed.
    if (group.slice(0, -1).some(f => f.kind !== 'image' && !f.endless && !(f.durationMs && f.durationMs > 0))) return { error: 'pending' };
    const result = assetRunInsert(group, tracks, null, at, undefined, stage, {
      lane: row?.lane ?? null,
      insertTrackAt: row ? null : sound ? bottom : 0,
    });
    if ('error' in result) return result;
    if (result.inserts.length !== group.length) return { error: 'not-clip' };
    // Split points are millisecond source boundaries. Rounding each segment up to a frame
    // independently introduces black gaps and increasing audio drift across a long interview.
    const trimmed = group.some(f => f.range);
    let cursor = result.inserts[0]!.at;
    for (const insert of result.inserts) {
      if (insert.track == null) return { error: 'pending' };
      ops.push({ op: 'insert', clip: insert.element as never, at: trimmed ? cursor : insert.at, track: insert.track });
      cursor = Math.round(cursor * 1000 + insert.durMs) / 1000;
    }
  }
  return { ops };
}
