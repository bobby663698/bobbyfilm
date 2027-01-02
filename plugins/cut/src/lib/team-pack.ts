import type { Op } from '@bobbyfilm/film/page';
import type { TeamRequest, ProjectFile, TeamSource } from 'bobbyfilm/editor';

export function teamMedia(files:readonly ProjectFile[]) {
  const items=(kind:'video'|'audio'):TeamSource[] => files.filter(f=>f.kind===kind).map(f=>({
    path:f.path, size:f.size, mtimeMs:f.mtimeMs, durationMs:f.durationMs, missing:!!f.link?.missing,
  }));
  return {sources:items('video'),sounds:items('audio')};
}

const ms = (time: number) => Math.round(time * 1000);
const sec = (millis: number) => millis / 1000;

/**
 * Add detail and sound after all main-track insertions. Opening each row at the top
 * at that point keeps every existing track index valid during the main edit.
 * Source identity, in/out and placement are checked by checkTransfer before this runs.
 */
export function teamLayers(ops: readonly Op[], request: TeamRequest): Op[] {
  const {styling, soundSource} = request;
  const details = [...(request.overlays ?? [])].sort((a,b) => a.at-b.at);
  if (!details.length && !styling?.sound) return [];
  const first = ops[0];
  if (first?.op !== 'insert' || first.at == null || !Number.isFinite(first.at) || ops.length !== request.shots.length)
    throw Error('主轨插入位置不确定，无法添加包装。');

  const base = ms(first.at);
  let cursor = base;
  for (const [i, op] of ops.entries()) {
    const shot = request.shots[i]!;
    if (op.op !== 'insert' || op.at == null || ms(op.at) !== cursor || op.clip?.src !== shot.path ||
        op.clip.time?.length !== 2 || ms(op.clip.time[0]) !== ms(shot.start) || ms(op.clip.time[1]) !== ms(shot.end))
      throw Error('主轨与分镜不匹配，请重新分析。');
    cursor += ms(shot.end)-ms(shot.start);
  }

  const layers: Op[] = [];
  for (const [i, shot] of details.entries()) {
    const length = ms(shot.end) - ms(shot.start);
    const fade = sec(Math.min(160, Math.floor(length / 4)));
    layers.push({
      op:'insert', track:i === 0 ? {insert:0} : 0, at:sec(base + ms(shot.at)),
      clip:{
        src:shot.path, time:[sec(ms(shot.start)), sec(ms(shot.end))],
        style:'object-fit: cover', volume:0,
        ...(styling?.motion && fade > 0 ? {overrides:[{fade:[fade, fade]}]} : {}),
      },
    });
  }

  // A single short accent on a fresh track. Do not touch the gain, edit points
  // or transitions of the original programme even when the accent is cut short.
  if (styling?.sound) {
    if (!soundSource?.durationMs || soundSource.path !== styling.sound) throw Error('请重新选择音效。');
    const at = base + ms(details[0]?.at ?? 0);
    const length = Math.min(Math.floor(soundSource.durationMs), 2000, cursor - at);
    if (!(length > 0)) throw Error('音效无法放在主画面范围内。');
    const fade = sec(Math.min(100, Math.floor(length / 4)));
    layers.push({
      op:'insert', track:{insert:0}, at:sec(at),
      clip:{
        src:styling.sound, time:[0, sec(length)], volume:0.12,
        ...(fade > 0 ? {overrides:[{fade:[Math.min(0.01,fade),fade]}]} : {}),
      },
    });
  }
  return layers;
}
