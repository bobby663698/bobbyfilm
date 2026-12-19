/**
 * Turn a URL into a QR code image for the export tray's "View on phone" (lib/lan-share on the server serves the file).
 *
 * Uses the `qrcode` package (MIT), its browser build through Vite. `matrix()` returns a square boolean grid
 * (true = dark); `svg()` renders it as a markup string with a quiet zone. No network: the library is bundled.
 */

// qrcode ships no TypeScript declarations; its browser build exposes `create(text, opts)`.
// @ts-ignore - untyped CommonJS package, resolved by Vite's CJS interop
import QRCode from 'qrcode';

interface QrModules {
  size: number;
  get(row: number, col: number): number | boolean;
}

/** Encode text into a QR matrix (true = dark). Error-correction M keeps a phone scan reliable on screen. */
export function matrix(text: string): { size: number; cells: boolean[][] } {
  const qr = (QRCode as { create: (t: string, o: { errorCorrectionLevel: string }) => { modules: QrModules } })
    .create(text, { errorCorrectionLevel: 'M' });
  const modules = qr.modules;
  const size = modules.size;
  const cells: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) row.push(Boolean(modules.get(r, c)));
    cells.push(row);
  }
  return { size, cells };
}

/** Render a QR matrix as an SVG string (dark modules on a white field, with a quiet zone). */
export function svg(text: string, opts: { scale?: number; quiet?: number; dark?: string; light?: string } = {}): string {
  const { size, cells } = matrix(text);
  const scale = opts.scale ?? 6;
  const quiet = opts.quiet ?? 4;
  const dark = opts.dark ?? '#000000';
  const light = opts.light ?? '#ffffff';
  const dim = (size + quiet * 2) * scale;
  const rects: string[] = [];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    if (cells[r][c]) rects.push(`<rect x="${(c + quiet) * scale}" y="${(r + quiet) * scale}" width="${scale}" height="${scale}"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="${light}"/><g fill="${dark}">${rects.join('')}</g></svg>`;
}
