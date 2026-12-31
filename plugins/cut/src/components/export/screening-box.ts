export type ScreenBox = { x: number; y: number; w: number; h: number };
type Area = { left: number; top: number; width: number; height: number };
type Point = { x: number; y: number };

/** Object-fit: contain, positioned at the centre. Coordinates are relative to the actual picture. */
export function pictureArea(width: number, height: number, videoWidth: number, videoHeight: number): Area | null {
  if (![width, height, videoWidth, videoHeight].every(n => Number.isFinite(n) && n > 0)) return null;
  const scale = Math.min(width / videoWidth, height / videoHeight);
  const w = videoWidth * scale, h = videoHeight * scale;
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

/** A drag must start in the picture. Pointer capture may take its other end outside. */
export function boxBetween(area: Area, start: Point, end: Point): ScreenBox | null {
  const { left, top, width, height } = area;
  if (![left, top, width, height, start.x, start.y, end.x, end.y].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const x = start.x - left, y = start.y - top;
  if (x < 0 || x > width || y < 0 || y > height) return null;
  const x2 = Math.min(width, Math.max(0, end.x - left)), y2 = Math.min(height, Math.max(0, end.y - top));
  const w = Math.abs(x2 - x), h = Math.abs(y2 - y);
  if (w < 3 || h < 3) return null;
  return { x: Math.min(x, x2) / width, y: Math.min(y, y2) / height, w: w / width, h: h / height };
}

type FrameNote = { projectId?: unknown; itemId?: unknown; sourceVersion?: unknown; frameMs?: unknown; box?: unknown };
export function boxAtFrame(note: FrameNote, project: string, item: string, version: string, ms: number): ScreenBox | null {
  if (!project || !item || !version || note.projectId !== project || note.itemId !== item || note.sourceVersion !== version ||
      note.frameMs !== ms || !Number.isSafeInteger(ms) || ms < 0 || !note.box || typeof note.box !== 'object') return null;
  const { x, y, w, h } = note.box as ScreenBox;
  return [x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 + Number.EPSILON && y + h <= 1 + Number.EPSILON
    ? { x, y, w, h } : null;
}
