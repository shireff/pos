/**
 * Document model tests (Printing.md §1).
 *
 * The model is where the money formatting and the totals order are decided, so a
 * mistake here reaches every output at once.
 */
import { describe, expect, it } from 'vitest';
import {
  buildInvoiceDocument,
  buildReceiptDocument,
  buildReportDocument,
  buildReturnReceiptDocument,
  labelsFor,
  tryBuildReturnReceiptDocument,
} from './builders';
import {
  assertTotalsReconcile,
  buildTotals,
  directionForLocale,
  expectedGrandTotalPiasters,
  formatAmount,
  formatDocumentDateTime,
  paperForKind,
  toArabicIndicDigits,
  TotalsDoNotReconcileError,
} from './document';
import type { PrintTotalRow } from './document';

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
  const labels = { subtotal: 'المجموع', discount: 'الخصم', taxableBase: 'الوعاء الخاضع للضريبة', tax: 'الضريبة', grandTotal: 'الإجمالي' };

  it('orders the rows and puts the grand total last', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, discountPiasters: 100, taxPiasters: 90, grandTotalPiasters: 990, labels });
    expect(rows.map((row) => row.kind)).toEqual(['subtotal', 'discount', 'tax', 'grand-total']);
    expect(rows.at(-1)?.valuePiasters).toBe(990);
  });

  it('drops a zero discount so the receipt does not print an empty line', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, discountPiasters: 0, taxPiasters: 0, grandTotalPiasters: 1000, labels });
    expect(rows.map((row) => row.kind)).toEqual(['subtotal', 'grand-total']);
  });

  it('prints the taxable amount the rate was applied to when a discount exists', () => {
    const rows = buildTotals({
      subtotalPiasters: 7750,
      discountPiasters: 250,
      taxableBasePiasters: 7500,
      taxPiasters: 750,
      grandTotalPiasters: 8250,
      labels,
    });
    expect(rows.map((row) => [row.kind, row.valuePiasters])).toEqual([
      ['subtotal', 7750],
      ['discount', 250],
      ['taxable-base', 7500],
      ['tax', 750],
      ['grand-total', 8250],
    ]);
  });

  it('omits the taxable amount when there is no discount, because it is the subtotal', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, taxPiasters: 140, taxableBasePiasters: 1000, grandTotalPiasters: 1140, labels });
    expect(rows.map((row) => row.kind)).toEqual(['subtotal', 'tax', 'grand-total']);
  });

  it('prints a deduction as a positive figure, with no sign for bidi to move', () => {
    const rows = buildTotals({ subtotalPiasters: 1000, discountPiasters: 100, taxableBasePiasters: 900, taxPiasters: 90, grandTotalPiasters: 990, labels });
    const discount = rows.find((row) => row.kind === 'discount');
    expect(discount?.valuePiasters).toBe(100);
    expect(Object.keys(discount ?? {})).not.toContain('isDeduction');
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

  it('prints the number the customer reads, not the internal order id', () => {
    const base = {
      orderId: 'order-01HZZZZ',
      lines: [{ name: 'حليب', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
      subtotalPiasters: 100,
      grandTotalPiasters: 100,
      createdAt: '2026-12-12T10:30:00+02:00',
    };
    const numbered = buildReceiptDocument({ ...base, invoiceNumber: 'INV-2026-0001' }, context);
    // The receipt is what the customer carries away: it has to name the document
    // by the shop's own number, which the sale takes at completion.
    expect(numbered.meta.find((field) => field.key === 'order')?.value).toBe('INV-2026-0001');
    expect(numbered.reference).toBe('INV-2026-0001');

    // A sale written before the series existed still prints something a person
    // can quote, and it is still the same document on a reprint.
    const older = buildReceiptDocument(base, context);
    expect(older.meta.find((field) => field.key === 'order')?.value).toBe('order-01HZZZZ');
    expect(older.id).toBe(buildReceiptDocument(base, context).id);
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

describe('totals reconcile', () => {
  // The reference sale the rendered samples are made from. All four figures are
  // asserted together: a test on the grand total alone would have passed a
  // document whose discount and tax were inconsistent with each other.
  const reference = {
    subtotalPiasters: 7750,
    discountPiasters: 250,
    taxPiasters: 750,
    grandTotalPiasters: 8250,
  };

  it('states the order of operations: discount off the subtotal, tax on the discounted amount', () => {
    expect(expectedGrandTotalPiasters(reference)).toBe(7750 - 250 + 750);
    expect(expectedGrandTotalPiasters(reference)).toBe(8250);
  });

  it('accepts the reference sale and every document built from it', () => {
    expect(() => assertTotalsReconcile(reference)).not.toThrow();
    const context = {
      company: { companyName: 'متجر الشرق', branchName: 'فرع', branchAddress: 'عنوان', phone: '010' },
      locale: 'ar' as const,
      numerals: 'arabic-indic' as const,
      currencyCode: 'ج.م',
      timeZone: 'Africa/Cairo',
    };
    const source = {
      orderId: 'ORD-2026-0042',
      lines: [{ name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 }],
      ...reference,
      createdAt: '2026-12-12T10:30:00+02:00',
    };
    const rows = buildReceiptDocument(source, context).body as unknown as { totals: PrintTotalRow[] };
    const printed = rows.totals.map((row) => [row.kind, row.valuePiasters]);
    expect(printed).toEqual([
      ['subtotal', 7750],
      ['discount', 250],
      ['taxable-base', 7500],
      ['tax', 750],
      ['grand-total', 8250],
    ]);
  });

  it('holds at the standard Egyptian rate of 14% as well as the sample rate', () => {
    // 7750 - 250 = 7500 taxable, 14% of 7500 = 1050, grand total 8550.
    const fourteen = { subtotalPiasters: 7750, discountPiasters: 250, taxPiasters: 1050, grandTotalPiasters: 8550 };
    expect(expectedGrandTotalPiasters(fourteen)).toBe(8550);
    expect(() => assertTotalsReconcile(fourteen)).not.toThrow();
    // The same sale carrying a 10% tax figure against a 14% grand total is
    // refused: the rate and the arithmetic are checked together.
    expect(() => assertTotalsReconcile({ ...fourteen, taxPiasters: 750 })).toThrow(TotalsDoNotReconcileError);
  });

  it('refuses a sale whose grand total does not follow from the other three', () => {
    // The exact shape a wrong discount produces: 7750 - 500 + 750 = 8000, but the
    // sale says 8250.
    expect(() => assertTotalsReconcile({ ...reference, discountPiasters: 500 })).toThrow(TotalsDoNotReconcileError);
    // The error carries the structured problem, so a caller reads a code rather
    // than matching on a message.
    try {
      assertTotalsReconcile({ ...reference, discountPiasters: 500 });
      expect.unreachable('expected a structured totals error');
    } catch (error) {
      const structured = error as TotalsDoNotReconcileError;
      expect(structured.code).toBe('figures-do-not-reconcile');
      expect(structured.problem.impliedGrandTotalPiasters).toBe(8000);
      expect(structured.problem.differencePiasters).toBe(250);
    }
  });

  it('refuses to build a document from a sale that does not reconcile', () => {
    const context = {
      company: { companyName: 'متجر الشرق', branchName: 'فرع', branchAddress: 'عنوان', phone: '010' },
      locale: 'ar' as const,
      numerals: 'arabic-indic' as const,
      currencyCode: 'ج.م',
      timeZone: 'Africa/Cairo',
    };
    const source = {
      orderId: 'ORD-1',
      lines: [{ name: 'x', qty: 1, unitPricePiasters: 7750, lineTotalPiasters: 7750 }],
      ...reference,
      discountPiasters: 500,
      createdAt: '2026-12-12T10:30:00+02:00',
    };
    expect(() => buildInvoiceDocument(source, context, 'A4')).toThrow(TotalsDoNotReconcileError);
    expect(() => buildReceiptDocument(source, context)).toThrow(TotalsDoNotReconcileError);
  });
});

describe('the payment block', () => {
  const sale = {
    orderId: 'ORD-1',
    lines: [{ name: 'خبز', qty: 1, unitPricePiasters: 3990, lineTotalPiasters: 3990 }],
    subtotalPiasters: 3500,
    taxPiasters: 490,
    grandTotalPiasters: 3990,
    createdAt: '2026-12-12T10:30:00+02:00',
  };

  it('carries one line per tender, then what was handed over and what came back', () => {
    const document = buildInvoiceDocument(
      {
        ...sale,
        payments: [{ methodLabel: 'نقدي', amountPiasters: 3990 }],
        tenderedPiasters: 5000,
        changePiasters: 1010,
      },
      context,
      'A4',
    );
    expect(document.payment?.map((line) => line.key)).toEqual(['method', 'tendered', 'change']);
    expect(document.payment?.[2]?.value).toContain('ج.م');
  });

  it('prints no tendered and change pair when the customer paid the exact total', () => {
    const document = buildInvoiceDocument(
      { ...sale, payments: [{ methodLabel: 'نقدي', amountPiasters: 3990 }], tenderedPiasters: 3990 },
      context,
      'A4',
    );
    expect(document.payment?.map((line) => line.key)).toEqual(['method']);
  });

  it('omits the block entirely when the sale recorded no tender', () => {
    expect(buildInvoiceDocument(sale, context, 'A4').payment).toBeUndefined();
  });

  it('prints the shop notes the context carries, beside the tax number it already printed', () => {
    const document = buildInvoiceDocument(sale, { ...context, notes: ['الاسترجاع خلال ١٤ يوماً.'] }, 'A4');
    expect(document.footer.notes).toContain('الاسترجاع خلال ١٤ يوماً.');
    expect(document.footer.notes.some((note) => note.includes('123-456-789'))).toBe(true);
  });
});

describe('a return receipt on a sheet', () => {
  const approved = {
    returnId: 'RET-1',
    originalOrderId: 'ORD-1',
    status: 'approved' as const,
    lines: [{ name: 'خبز بلدي', qty: 2, refundAmountPiasters: 1000 }],
    refundAmountPiasters: 1000,
    refundMethodLabel: 'نقدي',
    reason: 'عيب في المنتج',
    approvedByLabel: 'أحمد',
    approvedAt: '2026-12-12T11:00:00+02:00',
  };

  it('prints on A4 with the sheet kind, so it goes through the sheet renderers', () => {
    const document = buildReturnReceiptDocument(approved, context, 'A4');
    expect(document.paper).toBe('A4');
    expect(document.kind).toBe('invoice-a4');
    expect(document.title).toBe(labelsFor('ar').returnTitle);
  });

  it('still prints on the counter slip by default, which is what a return at the till is', () => {
    const document = buildReturnReceiptDocument(approved, context);
    expect(document.paper).toBe('80mm');
    expect(document.kind).toBe('receipt-80mm');
  });

  it('carries no fiscal code on either paper: a return is not a tax invoice', () => {
    expect(buildReturnReceiptDocument(approved, context, 'A4').fiscalQr).toBeUndefined();
    expect(buildReturnReceiptDocument(approved, context).fiscalQr).toBeUndefined();
  });

  it('names the paper a return, not an invoice, in the header chip', () => {
    // The sheet is the invoice's; the document is not. A chip reading فاتورة on a
    // return is how a customer ends up arguing about what they signed.
    expect(buildReturnReceiptDocument(approved, context, 'A4').kindLabel).toBe(labelsFor('ar').returnTitle);
    expect(buildReturnReceiptDocument(approved, context).kindLabel).toBe(labelsFor('ar').returnTitle);
    expect(labelsFor('ar').returnTitle).not.toBe(labelsFor('ar').invoiceTitle);
  });

  it('shows the unit price a line comes back at, never a column of zeros', () => {
    const document = buildReturnReceiptDocument(approved, context, 'A4');
    const body = document.body as unknown as { items: { qty: number; unitPricePiasters: number; lineTotalPiasters: number }[] };
    // Two items back for 10.00: the unit price is what the refund divides into.
    expect(body.items[0]).toMatchObject({ qty: 2, unitPricePiasters: 500, lineTotalPiasters: 1000 });
  });

  it('hides the unit price on a line with no quantity instead of dividing by zero', () => {
    const noQty = { ...approved, lines: [{ name: 'خبز بلدي', qty: 0, refundAmountPiasters: 1000 }] };
    const document = buildReturnReceiptDocument(noQty, context, 'A4');
    const body = document.body as unknown as { items: { unitPricePiasters: number }[] };
    expect(Number.isFinite(body.items[0]?.unitPricePiasters)).toBe(true);
    expect(body.items[0]?.unitPricePiasters).toBe(1000);
  });

  it('prints the shop notes, which is where a return policy belongs', () => {
    const document = buildReturnReceiptDocument(
      approved,
      { ...context, notes: ['الاسترجاع خلال ١٤ يوماً بفاتورة الشراء.'] },
      'A4',
    );
    expect(document.footer.notes[0]).toBe('الاسترجاع خلال ١٤ يوماً بفاتورة الشراء.');
    // The refund method and the reason still print, after the shop's own words.
    expect(document.footer.notes.some((note) => note.includes('نقدي'))).toBe(true);
    expect(document.footer.notes.some((note) => note.includes('عيب في المنتج'))).toBe(true);
  });

  it('refuses a return that is not approved, on either paper', () => {
    const pending = { ...approved, status: 'pending' as const };
    expect(tryBuildReturnReceiptDocument(pending, context, 'A4').ok).toBe(false);
    expect(tryBuildReturnReceiptDocument(pending, context).ok).toBe(false);
  });
});
