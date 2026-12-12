/**
 * The quotation (Printing.md §10).
 *
 * A quote is a price offered, not a fiscal document. These assert what makes it
 * one: the sheet's own chip, the quote's number and validity, no tax line and no
 * fiscal code, and a refusal when the offer has been withdrawn.
 */
import { describe, expect, it } from 'vitest';
import {
  buildQuotationDocument,
  labelsFor,
  tryBuildQuotationDocument,
  type DocumentContext,
  type QuoteSource,
} from './builders';

const company = { companyName: 'متجر الشرق', branchName: 'فرع القاهرة', taxRegistrationNumber: '310123456700003' };
const context: DocumentContext = {
  company,
  locale: 'ar',
  numerals: 'arabic-indic',
  currencyCode: 'ج.م',
  timeZone: 'Africa/Cairo',
};

const quote = (overrides: Partial<QuoteSource> = {}): QuoteSource => ({
  quoteId: 'Q-1',
  quoteNumber: 'QT-2026-0012',
  status: 'sent',
  customerName: 'منى عبد الله',
  lines: [
    { name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 3, unitPricePiasters: 500, lineTotalPiasters: 1500 },
  ],
  subtotalPiasters: 4500,
  totalPiasters: 4500,
  validUntil: '2026-12-31T23:59:00+02:00',
  createdAt: '2026-12-12T10:30:00+02:00',
  ...overrides,
});

describe('a quotation on a sheet', () => {
  it('prints on A4 under its own name, not as an invoice', () => {
    const document = buildQuotationDocument(quote(), context);
    expect(document.paper).toBe('A4');
    expect(document.kind).toBe('invoice-a4');
    expect(document.title).toBe(labelsFor('ar').quotationTitle);
    // The sheet is the invoice's; the chip must not call a price offer an invoice.
    expect(document.kindLabel).toBe('عرض سعر');
    expect(document.kindLabel).not.toBe(labelsFor('ar').invoiceTitle);
  });

  it('carries the quote number, the issue date and the day the price stops standing', () => {
    const document = buildQuotationDocument(quote(), context);
    expect(document.reference).toBe('QT-2026-0012');
    const rows = document.meta.map((field) => field.label);
    expect(rows).toContain(labelsFor('ar').quotationNumber);
    expect(rows).toContain(labelsFor('ar').validUntil);
    expect(rows).toContain(labelsFor('ar').customer);
    const validUntil = document.meta.find((field) => field.key === 'valid-until');
    // Formatted in the document's own numerals, and it is the validity date, not
    // the issue date.
    expect(validUntil?.value).toBe('٣١/١٢/٢٠٢٦ ٢٣:٥٩');
  });

  it('prints no tax line and no fiscal code: a quote carries no tax', () => {
    const document = buildQuotationDocument(quote(), context);
    const body = document.body as unknown as { totals: { kind: string }[] };
    expect(body.totals.some((row) => row.kind === 'tax')).toBe(false);
    expect(document.fiscalQr).toBeUndefined();
  });

  it('shows the discount as its own row when the quote has one', () => {
    const document = buildQuotationDocument(quote({ discountPiasters: 500, totalPiasters: 4000 }), context);
    const body = document.body as unknown as { totals: { kind: string; valuePiasters: number }[] };
    expect(body.totals).toEqual([
      { kind: 'subtotal', label: 'المجموع', valuePiasters: 4500 },
      { kind: 'discount', label: 'الخصم', valuePiasters: 500 },
      { kind: 'grand-total', label: 'الإجمالي', valuePiasters: 4000 },
    ]);
  });

  it('prints the quote note beside the shop notes', () => {
    const document = buildQuotationDocument(
      quote({ notes: 'الأسعار سارية على الكمية أعلاه فقط.' }),
      { ...context, notes: ['الأسعار لا تشمل التركيب.'] },
    );
    expect(document.footer.notes[0]).toBe('الأسعار لا تشمل التركيب.');
    expect(document.footer.notes[1]).toBe('الأسعار سارية على الكمية أعلاه فقط.');
  });

  it('says on its face that an expired offer has expired', () => {
    const document = buildQuotationDocument(quote({ status: 'expired' }), context);
    expect(document.footer.notes).toContain(labelsFor('ar').quotationExpired);
  });

  it('prints on A5 when the shop asks for A5', () => {
    const document = buildQuotationDocument(quote(), context, 'A5');
    expect(document.paper).toBe('A5');
    expect(document.kind).toBe('invoice-a5');
  });

  it('refuses a cancelled quote and says what to do instead', () => {
    const result = tryBuildQuotationDocument(quote({ status: 'cancelled' }), context);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problem.code).toBe('quote-cancelled');
    if (result.problem.code !== 'quote-cancelled') return;
    expect(result.problem.action.ar).toContain('لم يُطبع شيء');
    expect(result.problem.action.en).toContain('Nothing was printed');
  });

  it('refuses figures that do not reconcile, rather than printing arithmetic that is wrong', () => {
    const result = tryBuildQuotationDocument(quote({ totalPiasters: 4000 }), context);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problem.code).toBe('figures-do-not-reconcile');
  });
});
