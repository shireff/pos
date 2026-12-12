/**
 * Document model tests (Printing.md §1).
 *
 * The model is where the money formatting and the totals order are decided, so a
 * mistake here reaches every output at once.
 */
import { describe, expect, it } from 'vitest';
import { buildReceiptDocument, buildReportDocument, labelsFor } from './builders';
import { buildTotals, directionForLocale, formatAmount, formatDocumentDateTime, paperForKind, toArabicIndicDigits } from './document';

const company = { companyName: 'متجر الشرق', branchName: 'فرع القاهرة', taxRegistrationNumber: '123-456-789' };
const context = { company, locale: 'ar' as const, numerals: 'arabic-indic' as const, currencyCode: 'ج.م', timeZone: 'Africa/Cairo' };

describe('formatAmount', () => {
  it('groups thousands and keeps two fraction digits', () => {
    expect(formatAmount(1234567, 'latin')).toBe('12,345.67');
    expect(formatAmount(5, 'latin')).toBe('0.05');
    expect(formatAmount(-12345, 'latin')).toBe('-123.45');
  });

  it('switches digits and separators together for Arabic', () => {
    // ١٢٬٣٤٥٫٦٧ — Arabic-Indic digits with the Arabic thousands and decimal marks.
    expect(formatAmount(1234567, 'arabic-indic')).toBe('١٢٬٣٤٥٫٦٧');
    expect(formatAmount(5, 'arabic-indic')).toBe('٠٫٠٥');
  });

  it('converts only digits, leaving other characters alone', () => {
    expect(toArabicIndicDigits('12/12/2026 10:30')).toBe('١٢/١٢/٢٠٢٦ ١٠:٣٠');
  });

  it('rejects a non-finite value instead of printing NaN', () => {
    expect(() => formatAmount(Number.NaN)).toThrow(/finite/);
  });
});

describe('formatDocumentDateTime', () => {
  it('prints DD/MM/YYYY HH:mm in the document timezone', () => {
    expect(formatDocumentDateTime('2026-12-12T10:30:00+02:00', 'Africa/Cairo', 'latin')).toBe('12/12/2026 10:30');
    expect(formatDocumentDateTime('2026-12-12T10:30:00+02:00', 'Africa/Cairo', 'arabic-indic')).toBe('١٢/١٢/٢٠٢٦ ١٠:٣٠');
  });

  it('throws on an invalid instant rather than printing the current time', () => {
    expect(() => formatDocumentDateTime('not-a-date', 'Africa/Cairo')).toThrow(/invalid instant/);
  });
});

describe('buildTotals', () => {
  const labels = { subtotal: 'المجموع', discount: 'الخصم', tax: 'الضريبة', grandTotal: 'الإجمالي' };

  it('orders the rows and puts the grand total last', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, discountPiasters: 100, taxPiasters: 90, grandTotalPiasters: 990, labels });
    expect(rows.map((row) => row.kind)).toEqual(['subtotal', 'discount', 'tax', 'grand-total']);
    expect(rows.at(-1)?.valuePiasters).toBe(990);
  });

  it('drops a zero discount so the receipt does not print an empty line', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, discountPiasters: 0, taxPiasters: 0, grandTotalPiasters: 1000, labels });
    expect(rows.map((row) => row.kind)).toEqual(['subtotal', 'grand-total']);
  });

  it('marks a deduction so the renderer can sign it', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, discountPiasters: 100, grandTotalPiasters: 900, labels });
    expect(rows.find((row) => row.kind === 'discount')?.isDeduction).toBe(true);
  });
});

describe('document shape', () => {
  it('derives direction and paper from the locale and kind', () => {
    expect(directionForLocale('ar')).toBe('rtl');
    expect(directionForLocale('en')).toBe('ltr');
    expect(paperForKind('receipt-80mm')).toBe('80mm');
    expect(paperForKind('invoice-a5')).toBe('A5');
    expect(paperForKind('report')).toBe('A4');
  });

  it('builds a receipt with the licence name in the footer and the tax number in the notes', () => {
    const document = buildReceiptDocument(
      {
        orderId: 'ORD-1',
        lines: [{ name: 'حليب', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
        subtotalPiasters: 100,
        grandTotalPiasters: 100,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { ...context, company: { ...company, licenseName: 'شركة الشرق للتجارة' } },
    );
    expect(document.footer.licenseLine).toBe('شركة الشرق للتجارة');
    expect(document.footer.notes.join(' ')).toContain('123-456-789');
    expect(document.footer.closing).toBe(labelsFor('ar').thankYou);
  });

  it('gives the same sale the same id on a reprint', () => {
    const source = {
      orderId: 'ORD-1',
      lines: [],
      subtotalPiasters: 0,
      grandTotalPiasters: 0,
      createdAt: '2026-12-12T10:30:00+02:00',
    };
    expect(buildReceiptDocument(source, context).id).toBe(buildReceiptDocument(source, context).id);
  });

  it('carries report rows keyed by column so a missing cell is explicit', () => {
    const document = buildReportDocument(
      {
        reportId: 'daily',
        title: 'تقرير',
        period: '2026-12-01 → 2026-12-12',
        columns: [{ key: 'day', label: 'اليوم', weight: 1 }],
        rows: [{ cells: { day: 'الأحد' } }],
        generatedAt: '2026-12-12T23:00:00+02:00',
      },
      context,
    );
    expect(document.body.type).toBe('table');
    if (document.body.type === 'table') expect(document.body.rows[0].day).toBe('الأحد');
  });
});
