/**
 * A QR symbol drawn as inline SVG.
 *
 * Inline, not an image file and not a data URI: the menu document has to carry
 * everything it needs, and a vector code stays sharp at whatever size the shop
 * prints it, which a 300px PNG on a table card does not.
 *
 * The encoder is the repository's own (@packages/shared-kernel), so the code on a
 * table card and the code on a tax invoice come from one implementation. This file
 * only draws the matrix it is given.
 */
import { encodeQr, type QrMatrix } from '@packages/shared-kernel';

export interface QrSvgOptions {
  /** Printed width in millimetres. A table card wants 28mm or more. */
  readonly sizeMm: number;
  /** Quiet zone in modules. The specification requires four; fewer will not scan. */
  readonly quietZoneModules?: number;
}

export interface QrSvg {
  readonly svg: string;
  readonly matrix: QrMatrix;
  readonly sizeMm: number;
}

/**
 * Renders the symbol as one path with one rectangle per run of dark modules.
 *
 * A path rather than thousands of rect elements because the file is opened in a
 * browser on a shop machine and a table card can be printed twenty times; runs
 * keep it small and keep the edges exactly on module boundaries.
 */
export function renderQrSvg(text: string, options: QrSvgOptions): QrSvg {
  const quiet = options.quietZoneModules ?? 4;
  if (quiet < 4) {
    throw new Error('A QR quiet zone of less than four modules will not scan reliably.');
  }
  if (!(options.sizeMm > 0)) throw new Error('A QR code needs a printed size in millimetres.');

  const matrix = encodeQr(text);
  const extent = matrix.size + quiet * 2;
  const runs: string[] = [];

  for (let y = 0; y < matrix.size; y++) {
    let x = 0;
    while (x < matrix.size) {
      if (!matrix.modules[y][x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < matrix.size && matrix.modules[y][x]) x++;
      runs.push(`M${start + quiet} ${y + quiet}h${x - start}v1h${start - x}z`);
    }
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extent} ${extent}" ` +
    `width="${options.sizeMm}mm" height="${options.sizeMm}mm" shape-rendering="crispEdges" role="img">` +
    `<rect width="${extent}" height="${extent}" fill="#ffffff"/>` +
    `<path d="${runs.join('')}" fill="#000000"/>` +
    `</svg>`;

  return { svg, matrix, sizeMm: options.sizeMm };
}
