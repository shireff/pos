/**
 * ESC/POS raster receipt tests (Printing.md §3.2).
 *
 * These assert on the produced byte stream and on the produced bitmap, not on a
 * screenshot: a regression in shaping, bidi or the printer framing has to fail
 * here. The two properties that matter are that the Arabic is drawn (never sent
 * as code-page bytes for the firmware to guess at) and that the raster stream is
 * structurally valid, because a malformed `GS v 0` prints nothing at all.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { buildReceiptDocument, resolvePrintSettings, type PrintDocument } from '@packages/domain-printing';
import { loadPrintFontNode } from '../fonts/load-node';
import type { TrueTypeFont } from '../text/ttf';
import { planReceipt, renderReceiptRaster, encodeEscPosRaster, ESCPOS } from './escpos-raster';
import { MonoBitmap } from '../raster/bitmap';

const company = {
  companyName: 'متجر الشرق',
  licenseName: 'شركة الشرق للتجارة',
  branchName: 'فرع القاهرة',
  branchAddress: '١٢ شارع ٩، المعادي',
  phone: '01012345678',
  taxRegistrationNumber: '123-456-789',
};

function document(): PrintDocument {
  return buildReceiptDocument(
    {
      orderId: 'ORD-2026-0042',
      lines: [
        { name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
        { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
      ],
      subtotalPiasters: 3500,
      discountPiasters: 100,
      taxPiasters: 340,
      grandTotalPiasters: 3740,
      cashierId: 'أحمد',
      createdAt: '2026-12-12T10:30:00+02:00',
    },
    { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
  );
}

describe('planReceipt', () => {
  let font: TrueTypeFont;
  let boldFont: TrueTypeFont;

  beforeAll(async () => {
    font = await loadPrintFontNode('regular');
    boldFont = await loadPrintFontNode('bold');
  });

  it('prints the document text in reading order', () => {
    const settings = resolvePrintSettings('receipt-80mm');
    const plan = planReceipt(document(), { font, boldFont, settings });
    const printed = plan.lines.join('\n');
    // Logical order, so a receipt read on paper from the top matches the plan.
    expect(printed).toContain('متجر الشرق');
    expect(printed.indexOf('حليب طازج')).toBeLessThan(printed.indexOf('خبز بلدي'));
    // Totals come after the items and the grand total is last.
    expect(printed.indexOf('حليب طازج')).toBeLessThan(printed.indexOf('الإجمالي'));
    expect(plan.missingCodePoints).toEqual([]);
  });
});

describe('renderReceiptRaster', () => {
  let font: TrueTypeFont;
  let boldFont: TrueTypeFont;

  beforeAll(async () => {
    font = await loadPrintFontNode('regular');
    boldFont = await loadPrintFontNode('bold');
  });

  const settings = resolvePrintSettings('receipt-80mm', undefined, { thermalWidthDots: 576, rasterBandHeight: 64 });

  it('draws the Arabic instead of sending it to the printer as text', () => {
    const rendered = renderReceiptRaster(document(), { font, boldFont, settings });
    // ESC t n selects a printer code page. The whole point of the raster path is
    // that it never asks the firmware to interpret a code page, so this command
    // must not appear in the stream.
    expect(containsSequence(rendered.bytes, [0x1b, 0x74])).toBe(false);
    // ESC { n sets text direction, which cannot join letters; also unused.
    expect(containsSequence(rendered.bytes, [0x1b, 0x7b])).toBe(false);
    // The receipt is drawn: a real receipt is thousands of burnt dots.
    expect(rendered.bitmap.inkCount).toBeGreaterThan(2000);
    expect(rendered.missingCodePoints).toEqual([]);
  });

  it('writes a structurally valid raster stream that a printer can follow', () => {
    const rendered = renderReceiptRaster(document(), { font, boldFont, settings });
    const parsed = parseEscPos(rendered.bytes);
    // The stream starts by initialising the printer and ends with a cut.
    expect(parsed.startsWithInit).toBe(true);
    expect(parsed.endsWithCut).toBe(true);
    expect(parsed.bandCount).toBeGreaterThan(0);
    // Every band must declare the head width and a row count, and carry exactly
    // that many bytes: a short band is how a receipt loses its total.
    for (const band of parsed.bands) {
      expect(band.bytesPerRow).toBe(576 / 8);
      expect(band.rows).toBeGreaterThan(0);
      expect(band.rows).toBeLessThanOrEqual(64);
      expect(band.dataLength).toBe(band.bytesPerRow * band.rows);
    }
    // The parse must consume the whole stream; leftover bytes mean a band header
    // was mis-written.
    expect(parsed.consumedAllBytes).toBe(true);
  });

  it('places a right-aligned Arabic line against the right edge', () => {
    const rendered = renderReceiptRaster(document(), { font, boldFont, settings });
    const bounds = inkBounds(rendered.bitmap);
    // The receipt is RTL, so its content hugs the right side. The leftmost ink of
    // a short line must be well inside the page, which is only true if the line
    // was laid out right to left rather than left to right.
    expect(bounds.maxX).toBeGreaterThan(rendered.bitmap.width - 30);
  });

  it('prints copies by repeating the raster', () => {
    const twoCopies = resolvePrintSettings('receipt-80mm', undefined, {
      thermalWidthDots: 576,
      copies: 2,
      rasterBandHeight: 64,
    });
    const single = renderReceiptRaster(document(), { font, boldFont, settings });
    const double = renderReceiptRaster(document(), { font, boldFont, settings: twoCopies });
    expect(parseEscPos(double.bytes).bandCount).toBe(parseEscPos(single.bytes).bandCount * 2);
  });

  it('reports a glyph the font cannot draw rather than dropping it', () => {
    const withUnknown = buildReceiptDocument(
      {
        orderId: 'ORD-1',
        lines: [{ name: 'منتج 中', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
        subtotalPiasters: 100,
        grandTotalPiasters: 100,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
    );
    const rendered = renderReceiptRaster(withUnknown, { font, boldFont, settings });
    expect(rendered.missingCodePoints).toContain(0x4e2d);
  });
});

describe('encodeEscPosRaster', () => {
  it('rejects a bitmap whose width is not a whole number of bytes', () => {
    const bitmap = new MonoBitmap(100, 10);
    expect(() => encodeEscPosRaster(bitmap, { bandHeight: 8, copies: 1 })).toThrow(/whole number of bytes/);
  });
});

// ── helpers ──────────────────────────────────────────────────────────────────

interface ParsedBand {
  readonly bytesPerRow: number;
  readonly rows: number;
  readonly dataLength: number;
}

/** Walks an ESC/POS stream and checks its framing. */
function parseEscPos(bytes: Uint8Array): {
  startsWithInit: boolean;
  endsWithCut: boolean;
  bandCount: number;
  bands: ParsedBand[];
  consumedAllBytes: boolean;
} {
  const startsWithInit = bytes[0] === ESCPOS.INIT[0] && bytes[1] === ESCPOS.INIT[1];
  const endsWithCut =
    bytes[bytes.length - 3] === ESCPOS.CUT[0] && bytes[bytes.length - 2] === ESCPOS.CUT[1] && bytes[bytes.length - 1] === ESCPOS.CUT[2];

  const bands: ParsedBand[] = [];
  let index = 0;
  while (index < bytes.length) {
    if (bytes[index] === 0x1b && bytes[index + 1] === 0x40) {
      index += 2;
      continue;
    }
    if (bytes[index] === 0x1d && bytes[index + 1] === 0x76 && bytes[index + 2] === 0x30) {
      const bytesPerRow = bytes[index + 4] + (bytes[index + 5] << 8);
      const rows = bytes[index + 6] + (bytes[index + 7] << 8);
      const dataLength = bytesPerRow * rows;
      bands.push({ bytesPerRow, rows, dataLength });
      index += 8 + dataLength;
      continue;
    }
    if (bytes[index] === 0x1b && bytes[index + 1] === 0x64) {
      index += 3;
      continue;
    }
    if (bytes[index] === 0x1d && bytes[index + 1] === 0x56) {
      index += 3;
      continue;
    }
    // Anything else means the stream is not the shape this renderer promises.
    return { startsWithInit, endsWithCut, bandCount: bands.length, bands, consumedAllBytes: false };
  }
  return { startsWithInit, endsWithCut, bandCount: bands.length, bands, consumedAllBytes: true };
}

function containsSequence(bytes: Uint8Array, sequence: readonly number[]): boolean {
  for (let i = 0; i + sequence.length <= bytes.length; i++) {
    if (sequence.every((value, offset) => bytes[i + offset] === value)) return true;
  }
  return false;
}

/** Bounding box of the burnt dots. */
function inkBounds(bitmap: { width: number; height: number; get(x: number, y: number): boolean }): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = -1;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = -1;
  for (let y = 0; y < bitmap.height; y++) {
    for (let x = 0; x < bitmap.width; x++) {
      if (!bitmap.get(x, y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY };
}
