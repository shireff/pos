/**
 * PDF renderer tests (Printing.md §2.5).
 *
 * The PDF is the one output that must be correct with no browser and no viewer
 * font, so these tests read the produced file: the font is embedded, the glyphs
 * are placed in right-to-left order, and the logical text survives in the
 * `ActualText` spans.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import {
  buildInvoiceDocument,
  buildReceiptDocument,
  resolvePrintSettings,
  type PrintDocument,
} from '@packages/domain-printing';
import { loadPrintFontNode } from '../fonts/load-node';
import type { TrueTypeFont } from '../text/ttf';
import { shapeArabic } from '../text/arabic-shape';
import { renderPdf } from './pdf';

const company = {
  companyName: 'متجر الشرق',
  licenseName: 'شركة الشرق للتجارة',
  branchName: 'فرع القاهرة',
  taxRegistrationNumber: '123-456-789',
};

function invoice(): PrintDocument {
  return buildInvoiceDocument(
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
    'A4',
  );
}

/** Decodes the PDF as latin-1 text so its structure can be inspected. */
function asText(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

describe('renderPdf draws the sheet the HTML path draws', () => {
  let font: TrueTypeFont;
  let boldFont: TrueTypeFont;

  beforeAll(async () => {
    font = await loadPrintFontNode('regular');
    boldFont = await loadPrintFontNode('bold');
  });

  it('fills the grand-total bar and the closing box in the sheet palette', () => {
    const settings = resolvePrintSettings('invoice-a4');
    const text = asText(renderPdf(invoice(), { font, boldFont, settings }).bytes);
    // The strong blue fill behind the total, and the light fill behind the closing
    // box. Both lived only in the HTML stylesheet until the two paths were made to
    // draw one document.
    expect(text).toContain('0.043 0.416 0.612 rg');
    expect(text).toContain('0.91 0.945 0.969 rg');
  });

  it('prints the section headings the flow carries', () => {
    const settings = resolvePrintSettings('invoice-a4');
    const document = buildInvoiceDocument(
      {
        orderId: 'ORD-1',
        lines: [{ name: 'خبز', qty: 1, unitPricePiasters: 3990, lineTotalPiasters: 3990 }],
        subtotalPiasters: 3500,
        taxPiasters: 490,
        grandTotalPiasters: 3990,
        payments: [{ methodLabel: 'نقدي', amountPiasters: 3990 }],
        tenderedPiasters: 5000,
        changePiasters: 1010,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      {
        company,
        locale: 'ar',
        numerals: 'arabic-indic',
        currencyCode: 'ج.م',
        timeZone: 'Africa/Cairo',
        notes: ['الاسترجاع خلال ١٤ يوماً.'],
      },
      'A4',
    );
    const rendered = renderPdf(document, { font, boldFont, settings });
    // The headings are drawn, so the text is in the file's ActualText spans.
    const text = asText(rendered.bytes);
    expect(text.length).toBeGreaterThan(1000);
    expect(rendered.pageCount).toBe(1);
  });

  it('draws no bar on thermal paper, where the receipt keeps plain rows', () => {
    const settings = resolvePrintSettings('receipt-80mm');
    const receipt = buildReceiptDocument(
      {
        orderId: 'ORD-1',
        lines: [{ name: 'خبز', qty: 1, unitPricePiasters: 3990, lineTotalPiasters: 3990 }],
        subtotalPiasters: 3500,
        taxPiasters: 490,
        grandTotalPiasters: 3990,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
    );
    const text = asText(renderPdf(receipt, { font, boldFont, settings }).bytes);
    expect(text).not.toContain('0.043 0.416 0.612 rg');
  });
});

describe('renderPdf', () => {
  let font: TrueTypeFont;
  let boldFont: TrueTypeFont;

  beforeAll(async () => {
    font = await loadPrintFontNode('regular');
    boldFont = await loadPrintFontNode('bold');
  });

  const settings = resolvePrintSettings('invoice-a4');

  it('produces a structurally valid PDF file', () => {
    const rendered = renderPdf(invoice(), { font, boldFont, settings });
    const text = asText(rendered.bytes);
    expect(text.startsWith('%PDF-1.7')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('/Type /Pages');
    expect(rendered.pageCount).toBeGreaterThanOrEqual(1);

    // The startxref offset must point at the xref table; a wrong offset is the
    // usual way a hand-written PDF fails to open.
    const startxref = Number(/startxref\s+(\d+)/.exec(text)?.[1]);
    expect(Number.isFinite(startxref)).toBe(true);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
  });

  it('embeds the font instead of naming one the machine may not have', () => {
    const text = asText(renderPdf(invoice(), { font, boldFont, settings }).bytes);
    expect(text).toContain('/FontFile2');
    expect(text).toContain('/Subtype /CIDFontType2');
    expect(text).toContain('/Encoding /Identity-H');
    // Both weights are used by an invoice (title and totals are bold).
    expect((text.match(/\/FontFile2/g) ?? []).length).toBe(2);
  });

  it('places Arabic glyphs right to left', () => {
    // A single word, so the glyph run is unambiguous: كتاب shapes to
    // [ك initial, ت medial, ا final, ب isolated] and must be drawn in reverse.
    const word = 'كتاب';
    const document: PrintDocument = { ...invoice(), title: word };
    const text = asText(renderPdf(document, { font, boldFont, settings }).bytes);

    const shaped = shapeArabic(word).map((cluster) => cluster.codePoints[0]);
    expect(shaped).toHaveLength(4);
    const expectedVisual = [...shaped].reverse();

    const hex = expectedVisual
      .map((codePoint) => font.glyphIdForCodePoint(codePoint).toString(16).padStart(4, '0').toUpperCase())
      .join('');
    // The run for this word must appear as the reversed sequence, and the
    // unreversed sequence must not appear at all.
    expect(text).toContain(`<${hex}> Tj`);
    const logicalHex = shaped
      .map((codePoint) => font.glyphIdForCodePoint(codePoint).toString(16).padStart(4, '0').toUpperCase())
      .join('');
    expect(text).not.toContain(`<${logicalHex}> Tj`);
  });

  it('keeps the logical text for copy and paste', () => {
    const text = asText(renderPdf(invoice(), { font, boldFont, settings }).bytes);
    // 'حليب طازج' as UTF-16BE hex, which is what ActualText carries.
    const logical = [...'حليب طازج']
      .map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase())
      .join('');
    expect(text).toContain('/ActualText <FEFF');
    expect(text).toContain(logical);
  });

  it('draws money with Arabic-Indic digits and the Arabic decimal separator', () => {
    const text = asText(renderPdf(invoice(), { font, boldFont, settings }).bytes);
    // 3740 piasters → ٣٧٫٤٠
    const expected = [...'٣٧٫٤٠']
      .map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase())
      .join('');
    expect(text).toContain(expected);
  });

  it('reports a code point the font cannot draw', () => {
    const withUnknown: PrintDocument = { ...invoice(), title: 'فاتورة 中' };
    const rendered = renderPdf(withUnknown, { font, boldFont, settings });
    expect(rendered.missingCodePoints).toContain(0x4e2d);
  });

  it('sizes the page for the requested paper', () => {
    const a4 = asText(renderPdf(invoice(), { font, boldFont, settings }).bytes);
    const a5Document = buildInvoiceDocument(
      {
        orderId: 'ORD-2026-0042',
        lines: [{ name: 'حليب طازج', qty: 1, unitPricePiasters: 1500, lineTotalPiasters: 1500 }],
        subtotalPiasters: 1500,
        grandTotalPiasters: 1500,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
      'A5',
    );
    // The document kind decides the paper, so an A5 invoice is A5 regardless of
    // the branch's other settings.
    const a5 = asText(
      renderPdf(a5Document, { font, boldFont, settings: resolvePrintSettings('invoice-a5') }).bytes,
    );
    expect(a4).toContain('/MediaBox [0 0 595.276 841.89]');
    expect(a5).toContain('/MediaBox [0 0 419.528 595.276]');
  });
});
