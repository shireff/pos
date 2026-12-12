/**
 * A monochrome bitmap and the outline fill the thermal path needs
 * (Printing.md §3.2).
 *
 * Thermal printers have one bit per dot: a dot is burnt or it is not. That makes
 * this the honest target for Arabic — there is no anti-aliasing to hide a
 * mis-shaped letter and no font on the printer to fall back on, so what is drawn
 * here is exactly what the paper shows. Outlines are filled with the nonzero
 * winding rule, which is what TrueType's own rasteriser uses, so counters (the
 * hole in م or ه) stay open instead of filling in.
 */
import type { GlyphContour } from '../text/ttf';

/** One `GS v 0` payload: `rows` rows of `bytesPerRow` bytes each. */
export interface RasterBand {
  readonly top: number;
  readonly rows: number;
  readonly bytesPerRow: number;
  readonly data: Uint8Array;
}

/** A 1-bit image; `1` is a burnt dot. Rows are packed most-significant-bit first. */
export class MonoBitmap {
  public readonly width: number;
  public readonly height: number;
  private readonly pixels: Uint8Array;

  public constructor(width: number, height: number) {
    if (!Number.isInteger(width) || width <= 0) {
      throw new Error(`MonoBitmap: width must be a positive integer, got ${width}`);
    }
    if (!Number.isInteger(height) || height <= 0) {
      throw new Error(`MonoBitmap: height must be a positive integer, got ${height}`);
    }
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height);
  }

  /** Sets a dot. Out-of-range coordinates are ignored, as a printer would. */
  public set(x: number, y: number, on = true): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.pixels[y * this.width + x] = on ? 1 : 0;
  }

  /** Reads a dot; false outside the canvas. */
  public get(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.pixels[y * this.width + x] === 1;
  }

  /** Fills a rectangle of dots. */
  public fillRect(x: number, y: number, width: number, height: number): void {
    for (let row = y; row < y + height; row++) {
      for (let column = x; column < x + width; column++) this.set(column, row, true);
    }
  }

  /** Number of burnt dots; used by tests and by the blank-band optimiser. */
  public get inkCount(): number {
    let count = 0;
    for (let i = 0; i < this.pixels.length; i++) count += this.pixels[i];
    return count;
  }

  /** True when the row contains no burnt dot. */
  public isRowBlank(y: number): boolean {
    const offset = y * this.width;
    for (let x = 0; x < this.width; x++) if (this.pixels[offset + x] === 1) return false;
    return true;
  }

  /**
   * The bitmap as ESC/POS raster data, split into bands of `bandHeight` rows.
   *
   * Each band is `width/8` bytes per row, most significant bit leftmost, which is
   * the layout `GS v 0` expects. Banding is not cosmetic: printers with a small
   * receive buffer drop the tail of a tall image, and a dropped tail on a receipt
   * is a missing total.
   */
  public toRasterBands(bandHeight: number): RasterBand[] {
    if (!Number.isInteger(bandHeight) || bandHeight <= 0) {
      throw new Error(`MonoBitmap.toRasterBands: bandHeight must be a positive integer, got ${bandHeight}`);
    }
    if (this.width % 8 !== 0) {
      throw new Error(`MonoBitmap.toRasterBands: width ${this.width} is not a whole number of bytes`);
    }
    const bytesPerRow = this.width / 8;
    const bands: RasterBand[] = [];
    for (let top = 0; top < this.height; top += bandHeight) {
      const rows = Math.min(bandHeight, this.height - top);
      const data = new Uint8Array(bytesPerRow * rows);
      for (let row = 0; row < rows; row++) {
        for (let byte = 0; byte < bytesPerRow; byte++) {
          let value = 0;
          for (let bit = 0; bit < 8; bit++) {
            if (this.pixels[(top + row) * this.width + byte * 8 + bit] === 1) value |= 0x80 >> bit;
          }
          data[row * bytesPerRow + byte] = value;
        }
      }
      bands.push({ top, rows, bytesPerRow, data });
    }
    return bands;
  }

  /** Raw packed rows for the whole bitmap, for PNG export and pixel assertions. */
  public toPackedRows(): Uint8Array {
    return this.toRasterBands(this.height)[0]?.data ?? new Uint8Array(0);
  }
}

/** Maps font units onto the bitmap: scale, then flip the y axis, then offset. */
export interface GlyphTransform {
  readonly scale: number;
  /** Device x of the glyph origin. */
  readonly originX: number;
  /** Device y of the baseline. */
  readonly baselineY: number;
}

const CURVE_STEPS = 8;

/**
 * Fills a glyph's contours into the bitmap.
 *
 * Every contour is flattened to a polygon (quadratic curves sampled at a fixed
 * step count that is fine at thermal resolutions) and then filled scanline by
 * scanline using the nonzero winding rule.
 */
export function fillGlyph(bitmap: MonoBitmap, contours: readonly GlyphContour[], transform: GlyphTransform): void {
  const polygons: Array<Array<{ x: number; y: number }>> = [];
  for (const contour of contours) {
    const polygon = flattenContour(contour, transform);
    if (polygon.length >= 3) polygons.push(polygon);
  }
  if (polygons.length === 0) return;

  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const polygon of polygons) {
    for (const point of polygon) {
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
  }
  const firstRow = Math.max(0, Math.floor(minY));
  const lastRow = Math.min(bitmap.height - 1, Math.ceil(maxY));

  for (let row = firstRow; row <= lastRow; row++) {
    const sampleY = row + 0.5;
    const crossings: Array<{ x: number; winding: number }> = [];
    for (const polygon of polygons) {
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i];
        const b = polygon[(i + 1) % polygon.length];
        // Half-open test on y so a vertex shared by two edges is counted once.
        const goesDown = a.y <= sampleY && b.y > sampleY;
        const goesUp = b.y <= sampleY && a.y > sampleY;
        if (!goesDown && !goesUp) continue;
        const t = (sampleY - a.y) / (b.y - a.y);
        const x = a.x + t * (b.x - a.x);
        crossings.push({ x, winding: goesDown ? 1 : -1 });
      }
    }
    if (crossings.length < 2) continue;
    crossings.sort((left, right) => left.x - right.x);
    let winding = 0;
    for (let i = 0; i < crossings.length - 1; i++) {
      winding += crossings[i].winding;
      if (winding === 0) continue;
      const from = Math.max(0, Math.ceil(crossings[i].x - 0.5));
      const to = Math.min(bitmap.width - 1, Math.floor(crossings[i + 1].x - 0.5));
      for (let column = from; column <= to; column++) bitmap.set(column, row, true);
    }
  }
}

/**
 * Converts a TrueType contour to a device-space polygon.
 *
 * TrueType stores a contour as a mix of on-curve points and quadratic control
 * points, and an off-curve point between two other off-curve points implies an
 * on-curve midpoint between them. Handling that implication is what keeps letters
 * like س smooth instead of collapsing to straight chords.
 */
export function flattenContour(
  contour: GlyphContour,
  transform: GlyphTransform,
): Array<{ x: number; y: number }> {
  if (contour.length === 0) return [];
  const toDevice = (point: { x: number; y: number }): { x: number; y: number } => ({
    x: transform.originX + point.x * transform.scale,
    y: transform.baselineY - point.y * transform.scale,
  });

  // Find a starting on-curve point; if the contour has none, start at the
  // implied midpoint between the first two points.
  let startIndex = contour.findIndex((point) => point.onCurve);
  let start: { x: number; y: number };
  if (startIndex === -1) {
    const a = contour[0];
    const b = contour[1 % contour.length];
    start = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    startIndex = 0;
  } else {
    start = { x: contour[startIndex].x, y: contour[startIndex].y };
  }

  const polygon: Array<{ x: number; y: number }> = [toDevice(start)];
  let current = start;
  const count = contour.length;

  for (let step = 1; step <= count; step++) {
    const point = contour[(startIndex + step) % count];
    if (point.onCurve) {
      current = point;
      polygon.push(toDevice(current));
      continue;
    }
    // Off-curve: the next point is either on-curve (the segment end) or another
    // off-curve point, in which case the implied midpoint ends this segment.
    const next = contour[(startIndex + step + 1) % count];
    const end = next.onCurve
      ? next
      : { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2, onCurve: true };
    for (let sample = 1; sample <= CURVE_STEPS; sample++) {
      const t = sample / CURVE_STEPS;
      const inverse = 1 - t;
      const x = inverse * inverse * current.x + 2 * inverse * t * point.x + t * t * end.x;
      const y = inverse * inverse * current.y + 2 * inverse * t * point.y + t * t * end.y;
      polygon.push(toDevice({ x, y }));
    }
    current = end;
    if (next.onCurve) step += 1; // consumed the endpoint
  }

  return polygon;
}
