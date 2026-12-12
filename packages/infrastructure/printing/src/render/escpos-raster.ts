/**
 * The 80mm thermal receipt renderer (Printing.md §3.2).
 *
 * Why raster, and not the printer's Arabic code page:
 *
 * ESC/POS text mode sends one byte per glyph and the printer looks the byte up
 * in a code page. That path cannot shape Arabic — the firmware has no joining
 * engine and no bidirectional algorithm, so it prints isolated letters in
 * whatever order the bytes arrive. Code page 864 exists, but it carries
 * unjoined letterforms only, which is why Arabic receipts printed that way read
 * as separate letters and reversed words. The same is true of the RTL direction
 * command (ESC { 1): it flips line order, it does not join letters or place
 * numbers correctly inside a line.
 *
 * So this renderer draws the receipt itself, with shaping and bidi resolved on
 * the host, and sends the result as a monochrome raster image (`GS v 0`). Every
 * ESC/POS printer understands raster data regardless of its code pages or
 * firmware language, and what is drawn is exactly what the paper shows.
 *
 * The raster goes out in short bands because printers with a small receive
 * buffer drop the tail of a tall image, which on a receipt means a missing total.
 */
import type { PrintDocument, PrintSettings } from '@packages/domain-printing';
import type { TrueTypeFont } from '../text/ttf';
import { layoutText } from '../text/layout';
import { MonoBitmap, fillGlyph } from '../raster/bitmap';
import type { PrintDesign } from './flow';
import { buildFlow, totalCellText, type FlowEmphasis } from './flow';
import { encodeQrMatrix } from '../qr/encode';

/** ESC/POS control bytes this renderer emits. */
export const ESCPOS = {
  /** ESC @ — initialise. */
  INIT: [0x1b, 0x40] as const,
  /** GS v 0 — print raster bit image. */
  RASTER: [0x1d, 0x76, 0x30] as const,
  /** GS V 0 — full cut. */
  CUT: [0x1d, 0x56, 0x00] as const,
} as const;

/**
 * Quiet zone around the QR, in modules. The QR standard asks for four; scanners
 * on cheap phone cameras need them, and a code printed flush against a text line
 * is the common reason a counter scan fails.
 */
const QR_QUIET_MODULES = 4;

/**
 * The widest a fiscal code may print on thermal paper: 30mm, about a third of an
 * 80mm head. 203dpi means 8 dots per millimetre, so 240 dots.
 */
const QR_MAX_WIDTH_DOTS = 240;

/** A module bigger than this is only for a payload too short to matter. */
const QR_MAX_DOTS_PER_MODULE = 8;

/** Type sizes and spacing in dots at scale 1, for a 203dpi 80mm head. */
const METRICS = {
  title: { size: 28, advance: 36 },
  bold: { size: 23, advance: 30 },
  body: { size: 22, advance: 29 },
  small: { size: 17, advance: 23 },
  /** Horizontal padding inside the 576-dot head. */
  padding: 18,
} as const;

/** One drawing instruction produced by the planning pass. */
type DrawOp =
  | {
      readonly kind: 'text';
      readonly y: number;
      readonly text: string;
      readonly size: number;
      readonly align: 'start' | 'end' | 'center';
      readonly bold: boolean;
    }
  | {
      readonly kind: 'row';
      readonly y: number;
      readonly label: string;
      readonly value: string;
      readonly size: number;
      readonly bold: boolean;
    }
  | { readonly kind: 'rule'; readonly y: number }
  | {
      readonly kind: 'qr';
      readonly y: number;
      readonly payload: string;
      readonly moduleCount: number;
      readonly moduleSize: number;
    };

/** A receipt planned onto a dot grid, before it is drawn. */
export interface ReceiptPlan {
  readonly width: number;
  readonly height: number;
  readonly ops: readonly DrawOp[];
  /** Text the receipt prints, in reading order, for tests and logs. */
  readonly lines: readonly string[];
  /** Code points the font could not draw; surfaced to the caller, never hidden. */
  readonly missingCodePoints: readonly number[];
}

export interface ReceiptRenderOptions {
  /** Page composition: the centred shop layout, or the split corporate one. */
  readonly design?: PrintDesign;
  readonly font: TrueTypeFont;
  readonly boldFont: TrueTypeFont;
  readonly settings: PrintSettings;
}

/** A rendered receipt: the bitmap for inspection and the bytes for the printer. */
export interface RenderedReceipt {
  readonly bitmap: MonoBitmap;
  readonly bytes: Uint8Array;
  readonly missingCodePoints: readonly number[];
}

/**
 * Plans the receipt onto a dot grid. Kept separate from drawing so tests can
 * assert on what the receipt says and in what order without reading pixels.
 */
export function planReceipt(document: PrintDocument, options: ReceiptRenderOptions): ReceiptPlan {
  const { settings } = options;
  const scale = settings.fontScale;
  const width = settings.thermalWidthDots;
  const inner = width - METRICS.padding * 2;
  const ops: DrawOp[] = [];
  const lines: string[] = [];
  const missing: number[] = [];
  let y = 8;

  const metricsFor = (
    emphasis: FlowEmphasis,
    extra = 1,
  ): { size: number; advance: number; bold: boolean } => {
    const base =
      emphasis === 'title'
        ? METRICS.title
        : emphasis === 'bold'
          ? METRICS.bold
          : emphasis === 'small'
            ? METRICS.small
            : METRICS.body;
    return {
      size: Math.round(base.size * scale * extra),
      advance: Math.round(base.advance * scale * extra),
      bold: emphasis === 'title' || emphasis === 'bold',
    };
  };

  const fontFor = (bold: boolean): TrueTypeFont => (bold ? options.boldFont : options.font);
  const defaultAlign = (): 'start' | 'end' => (document.direction === 'rtl' ? 'end' : 'start');

  const emitText = (
    value: string,
    emphasis: FlowEmphasis,
    align: 'start' | 'end' | 'center',
    fieldScale = 1,
  ): void => {
    const metrics = metricsFor(emphasis, fieldScale);
    const layout = layoutText(value, {
      font: fontFor(metrics.bold),
      size: metrics.size,
      maxWidth: inner,
      direction: document.direction,
      align,
      lineHeightFactor: 1,
    });
    for (const line of layout.lines) {
      ops.push({
        kind: 'text',
        y: y + metrics.advance - Math.round(metrics.size * 0.25),
        text: line.text,
        size: metrics.size,
        align,
        bold: metrics.bold,
      });
      lines.push(line.text);
      y += metrics.advance;
    }
    missing.push(...layout.missingCodePoints);
  };

  const emitRow = (
    label: string,
    value: string,
    emphasis: FlowEmphasis,
    strong = false,
    fieldScale = 1,
  ): void => {
    const metrics = metricsFor(strong ? 'bold' : emphasis, fieldScale);
    ops.push({
      kind: 'row',
      y: y + metrics.advance - Math.round(metrics.size * 0.25),
      label,
      value,
      size: metrics.size,
      bold: metrics.bold,
    });
    lines.push(`${label} ${value}`);
    y += metrics.advance;
  };

  const emitRule = (): void => {
    y += 6;
    ops.push({ kind: 'rule', y });
    y += 8;
  };

  const blocks = buildFlow(document, {
    showSku: settings.showSku,
    showTaxRegistration: settings.showTaxRegistration,
    footerLines: settings.footerLines,
    design: options.design,
  });

  for (const block of blocks) {
    switch (block.kind) {
      case 'text':
        emitText(block.text, block.emphasis, block.align, block.scale ?? 1);
        break;
      case 'row':
        emitRow(block.label, block.value, block.emphasis, block.strong, block.scale ?? 1);
        break;
      case 'thanks':
        // Sheets print this in a box; thermal paper prints the line where the
        // closing line has always been, at the foot of the receipt.
        emitText(block.text, 'bold', block.align, 1);
        break;
      case 'section':
        // A section is sheet matter (notes, payment details). Thermal paper never
        // emits one, and printing the heading and its lines is the honest
        // fallback if a caller ever does.
        emitText(block.title, 'bold', block.align, 1);
        for (const line of block.lines ?? []) emitText(line, 'small', block.align, 1);
        for (const row of block.rows ?? []) emitRow(row.label, row.value, 'body', false, 1);
        break;
      case 'rule':
        emitRule();
        break;
      case 'spacer':
        y += metricsFor('body').advance * block.lines;
        break;
      case 'totals':
        for (const total of block.rows) {
          // The grand total gets a little air above it so it reads as the answer
          // to the rows above rather than as one more of them.
          if (total.kind === 'grand-total') y += 4;
          emitRow(
            total.label,
            totalCellText(total, document),
            'body',
            total.kind === 'grand-total' || total.bold === true,
            total.scale ?? 1,
          );
        }
        break;
      case 'qr': {
        // Module size is chosen so the code fills a comfortable width without
        // overflowing the head: a code drawn too small is what makes a scanner
        // fail at the counter.
        const matrix = encodeQrMatrix(block.payload);
        const quiet = QR_QUIET_MODULES;
        // Sized so the receipt stays a receipt. A code may not take more than
        // QR_MAX_WIDTH_DOTS of the head: at 30mm it is about a third of an 80mm
        // slip, and the rest of the paper still carries the sale. The old rule
        // here filled the head instead, which on a 57-module payload drew 65mm of
        // code. The floor of 2 dots exists so a very long payload still draws
        // something a scanner can find; every size this picks was decoded from the
        // produced raster before it shipped.
        const moduleSize = Math.min(
          QR_MAX_DOTS_PER_MODULE,
          Math.max(2, Math.floor(QR_MAX_WIDTH_DOTS / (matrix.moduleCount + quiet * 2))),
        );
        ops.push({ kind: 'qr', y, payload: block.payload, moduleCount: matrix.moduleCount, moduleSize });
        y += (matrix.moduleCount + quiet * 2) * moduleSize + 6;
        if (block.caption) emitText(block.caption, 'small', 'center');
        break;
      }
      case 'table':
        // An 80mm head is too narrow for columns, so a table becomes a stacked
        // list rather than a table too small to read.
        for (const tableRow of block.rows) {
          const firstColumn = block.columns[0];
          emitText(tableRow[firstColumn.key] ?? '', 'body', defaultAlign());
          for (const column of block.columns.slice(1)) {
            emitRow(column.label, tableRow[column.key] ?? '', 'small');
          }
        }
        break;
    }
  }

  y += 8;
  return { width, height: Math.max(y, 40), ops, lines, missingCodePoints: missing };
}

/** Draws a plan into a 1-bit bitmap at the printer head width. */
export function drawReceiptPlan(plan: ReceiptPlan, document: PrintDocument, options: ReceiptRenderOptions): MonoBitmap {
  const bitmap = new MonoBitmap(plan.width, plan.height);
  const inner = plan.width - METRICS.padding * 2;
  const padding = METRICS.padding;
  const readingEdge: 'start' | 'end' = document.direction === 'rtl' ? 'end' : 'start';

  const drawText = (
    value: string,
    size: number,
    bold: boolean,
    align: 'start' | 'end' | 'center',
    baselineY: number,
  ): void => {
    const font = bold ? options.boldFont : options.font;
    const layout = layoutText(value, {
      font,
      size,
      maxWidth: inner,
      direction: document.direction,
      align,
      lineHeightFactor: 1,
    });
    for (const line of layout.lines) {
      for (const glyph of line.glyphs) {
        fillGlyph(bitmap, font.contours(glyph.glyphId), {
          scale: size / font.metrics.unitsPerEm,
          originX: Math.round(padding + glyph.x),
          baselineY,
        });
      }
    }
  };

  for (const op of plan.ops) {
    if (op.kind === 'qr') {
      const matrix = encodeQrMatrix(op.payload);
      const total = (op.moduleCount + QR_QUIET_MODULES * 2) * op.moduleSize;
      const originX = Math.max(0, Math.round((plan.width - total) / 2));
      const originY = op.y;
      // Two-module quiet zone on each side, then the modules themselves.
      for (let row = 0; row < op.moduleCount; row++) {
        for (let column = 0; column < op.moduleCount; column++) {
          if (!matrix.isDark(row, column)) continue;
          bitmap.fillRect(
            originX + (column + QR_QUIET_MODULES) * op.moduleSize,
            originY + (row + QR_QUIET_MODULES) * op.moduleSize,
            op.moduleSize,
            op.moduleSize,
          );
        }
      }
      continue;
    }
    if (op.kind === 'rule') {
      // A dashed rule reads as a tear line and survives a worn print head better
      // than a hairline that can drop out entirely.
      for (let x = padding; x < plan.width - padding; x += 2) bitmap.set(x, op.y, true);
      continue;
    }
    if (op.kind === 'text') {
      drawText(op.text, op.size, op.bold, op.align, op.y);
      continue;
    }
    // Two columns: the label sits at the reading edge, the value opposite.
    drawText(op.label, op.size, op.bold, readingEdge, op.y);
    drawText(op.value, op.size, op.bold, readingEdge === 'end' ? 'start' : 'end', op.y);
  }

  return bitmap;
}

/** Wraps raster bands in the ESC/POS commands a printer needs. */
export function encodeEscPosRaster(
  bitmap: MonoBitmap,
  options: { bandHeight: number; copies: number; feedLines?: number },
): Uint8Array {
  const chunks: number[] = [];
  const bands = bitmap.toRasterBands(options.bandHeight);

  for (let copy = 0; copy < options.copies; copy++) {
    chunks.push(...ESCPOS.INIT);
    for (const band of bands) {
      chunks.push(...ESCPOS.RASTER, 0x00);
      // xL xH are a byte count, not a dot count; yL yH are dot rows.
      chunks.push(band.bytesPerRow & 0xff, (band.bytesPerRow >> 8) & 0xff);
      chunks.push(band.rows & 0xff, (band.rows >> 8) & 0xff);
      for (const byte of band.data) chunks.push(byte);
    }
    chunks.push(0x1b, 0x64, options.feedLines ?? 3);
    chunks.push(...ESCPOS.CUT);
  }
  return new Uint8Array(chunks);
}

/** Renders the document as a thermal receipt: bitmap plus printer bytes. */
export function renderReceiptRaster(document: PrintDocument, options: ReceiptRenderOptions): RenderedReceipt {
  const plan = planReceipt(document, options);
  const bitmap = drawReceiptPlan(plan, document, options);
  const bytes = encodeEscPosRaster(bitmap, {
    bandHeight: options.settings.rasterBandHeight,
    copies: options.settings.copies,
  });
  return { bitmap, bytes, missingCodePoints: plan.missingCodePoints };
}
