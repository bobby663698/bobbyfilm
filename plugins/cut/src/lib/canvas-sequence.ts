/** Plan the entire transfer against one snapshot. Appending a board never uses the current playhead,
 * magnet, or selected overwrite target. The editor submits all inserts as one revision-checked undo step. */
import { assetRunInsert, type Op, type StageSize, type TimelineTrack } from '@bobbyfilm/film/page';
import type { ProjectFile } from 'bobbyfilm/editor';

type File = Pick<ProjectFile, 'kind' | 'path' | 'link' | 'durationMs' | 'w' | 'h' | 'endless' | 'reflows'>;
type Result = { ops: Op[] } | { error: 'not-clip' | 'pending' | 'locked' | 'hidden' | 'muted' };

export function canvasSequence(files: readonly File[], tracks: readonly TimelineTrack[], stage?: StageSize | null): Result {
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
    const group = files.filter(f => (f.kind === 'audio') === sound);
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
    for (const insert of result.inserts) {
      if (insert.track == null) return { error: 'pending' };
      ops.push({ op: 'insert', clip: insert.element as never, at: insert.at, track: insert.track });
    }
  }
  return { ops };
}
