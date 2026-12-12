/**
 * Totals check tests (Printing.md §1.4).
 *
 * Each case the owner named has a test here, because each one is a state a
 * cashier can actually reach: a discount bigger than the basket, a negative
 * total, a tax figure that does not match the configured rate, a one-piaster
 * rounding gap, an exempt line inside a taxed invoice, and a zero-total sale,
 * which is legitimate and must not be refused.
 */
import { describe, expect, it } from 'vitest';
import { tryBuildInvoiceDocument, tryBuildReceiptDocument, tryBuildReturnReceiptDocument } from './builders';
import type { DocumentContext, ReceiptSource } from './builders';
import { checkInvoiceTotals, TotalsDoNotReconcileError, assertTotalsReconcile } from './totals';

const context: DocumentContext = {
  company: { companyName: 'متجر الشرق', branchName: 'فرع', branchAddress: 'عنوان', phone: '010' },
  locale: 'ar',
  numerals: 'arabic-indic',
  currencyCode: 'ج.م',
  timeZone: 'Africa/Cairo',
  vatRatePercent: 14,
};

const sale = (overrides: Partial<ReceiptSource> = {}): ReceiptSource => ({
  orderId: 'ORD-1',
  lines: [{ name: 'حليب', qty: 1, unitPricePiasters: 7750, lineTotalPiasters: 7750 }],
  subtotalPiasters: 7750,
  discountPiasters: 250,
  taxPiasters: 1050,
  grandTotalPiasters: 8550,
  createdAt: '2026-12-12T10:30:00+02:00',
  ...overrides,
});

describe('checkInvoiceTotals', () => {
  it('passes the reference sale and reports nothing absorbed', () => {
    const check = checkInvoiceTotals({
      subtotalPiasters: 7750,
      discountPiasters: 250,
      taxPiasters: 1050,
      grandTotalPiasters: 8550,
      vatRatePercent: 14,
    });
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.absorbedRoundingPiasters).toBe(0);
  });

  it('refuses a discount larger than the items total, and says so in both languages', () => {
    const check = checkInvoiceTotals({ subtotalPiasters: 1000, discountPiasters: 1500, taxPiasters: 0, grandTotalPiasters: 0 });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.problem.code).toBe('discount-exceeds-subtotal');
    expect(check.problem.figures.discountPiasters).toBe(1500);
    expect(check.problem.message.ar).toContain('الخصم');
    expect(check.problem.message.en).toContain('discount');
    // The message tells the cashier what to do, and that nothing was lost.
    expect(check.problem.action.en).toContain('Nothing was printed');
    expect(check.problem.action.ar).toContain('لم يُطبع');
  });

  it('refuses a negative grand total', () => {
    const check = checkInvoiceTotals({ subtotalPiasters: 0, discountPiasters: 0, taxPiasters: 0, grandTotalPiasters: -100 });
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.problem.code).toBe('negative-total');
  });

  it('names a tax figure that does not match the configured rate', () => {
    // 14% of 10000 is 1400, not 1000. The rate is a setting, so this is a
    // configuration or item-category defect, not a rounding one.
    const check = checkInvoiceTotals({ subtotalPiasters: 10000, taxPiasters: 1000, grandTotalPiasters: 11000, vatRatePercent: 14 });
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.problem.code).toBe('tax-rate-mismatch');
      expect(check.problem.message.en).toContain('14%');
      expect(check.problem.message.en).toContain('14.00');
    }
  });

  it('absorbs a one-piaster rounding difference and reports what it absorbed', () => {
    const check = checkInvoiceTotals({
      subtotalPiasters: 7750,
      discountPiasters: 250,
      taxPiasters: 1050,
      grandTotalPiasters: 8551,
      vatRatePercent: 14,
    });
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.absorbedRoundingPiasters).toBe(1);
  });

  it('reports two piasters as a real disagreement, not rounding', () => {
    const check = checkInvoiceTotals({
      subtotalPiasters: 7750,
      discountPiasters: 250,
      taxPiasters: 1050,
      grandTotalPiasters: 8552,
    });
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.problem.code).toBe('figures-do-not-reconcile');
      expect(check.problem.differencePiasters).toBe(2);
    }
  });

  it('catches an exempt line left inside the amount the rate was applied to', () => {
    // 2000 of exempt goods in a 10000 basket: the taxable amount is 8000, so 14%
    // is 1120. A tax of 1400 means the rate was applied to the exempt line too.
    const check = checkInvoiceTotals({
      subtotalPiasters: 10000,
      taxPiasters: 1400,
      grandTotalPiasters: 11400,
      vatRatePercent: 14,
      exemptLineTotalPiasters: 2000,
    });
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.problem.code).toBe('exempt-line-in-taxed-invoice');
      expect(check.problem.figures.taxableBasePiasters).toBe(8000);
    }
  });

  it('accepts a mixed basket whose tax is worked out on the taxable lines only', () => {
    const check = checkInvoiceTotals({
      subtotalPiasters: 10000,
      taxPiasters: 1120,
      grandTotalPiasters: 11120,
      vatRatePercent: 14,
      exemptLineTotalPiasters: 2000,
    });
    expect(check.ok).toBe(true);
  });

  it('accepts a zero-total sale: a giveaway is a sale, not a defect', () => {
    const check = checkInvoiceTotals({ subtotalPiasters: 0, discountPiasters: 0, taxPiasters: 0, grandTotalPiasters: 0, vatRatePercent: 14 });
    expect(check.ok).toBe(true);
    const built = tryBuildInvoiceDocument(
      sale({
        lines: [{ name: 'عينة', qty: 1, unitPricePiasters: 0, lineTotalPiasters: 0 }],
        subtotalPiasters: 0,
        discountPiasters: 0,
        taxPiasters: 0,
        grandTotalPiasters: 0,
      }),
      context,
      'A4',
    );
    expect(built.ok).toBe(true);
  });
});

describe('a sale that cannot be issued', () => {
  it('returns a problem instead of throwing, and leaves the sale untouched', () => {
    const broken = sale({ taxPiasters: 750, grandTotalPiasters: 8550 });
    const before = structuredClone(broken);

    const result = tryBuildInvoiceDocument(broken, context, 'A4');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problem.code).toBe('tax-rate-mismatch');
      // Everything a caller needs to explain and investigate the failure.
      expect(result.problem.figures).toEqual({
        subtotalPiasters: 7750,
        discountPiasters: 250,
        taxableBasePiasters: 7500,
        taxPiasters: 750,
        grandTotalPiasters: 8550,
      });
      expect(result.problem.impliedGrandTotalPiasters).toBe(8250);
    }
    // Nothing was mutated: the sale and the basket are exactly as they were, and
    // no document exists to print half of.
    expect(broken).toEqual(before);
  });

  it('returns the same problem from the receipt and the invoice path', () => {
    const broken = sale({ taxPiasters: 750 });
    const receipt = tryBuildReceiptDocument(broken, context);
    const invoice = tryBuildInvoiceDocument(broken, context, 'A5');
    expect(receipt.ok).toBe(false);
    expect(invoice.ok).toBe(false);
    if (!receipt.ok && !invoice.ok) expect(receipt.problem).toEqual(invoice.problem);
  });

  it('keeps the fail-fast form for callers that cannot continue, with the same detail', () => {
    try {
      assertTotalsReconcile({ subtotalPiasters: 1000, taxPiasters: 0, grandTotalPiasters: 900 });
      expect.unreachable('expected a totals error');
    } catch (error) {
      expect(error).toBeInstanceOf(TotalsDoNotReconcileError);
      const structured = error as TotalsDoNotReconcileError;
      expect(structured.code).toBe('figures-do-not-reconcile');
      expect(structured.problem.differencePiasters).toBe(-100);
      expect(structured.problem.action.ar.length).toBeGreaterThan(0);
    }
  });
});

describe('return receipt', () => {
  const returnSource = (status: 'pending' | 'approved') => ({
    returnId: 'RET-2026-0007',
    originalOrderId: 'ORD-2026-0042',
    status,
    lines: [{ name: 'حليب طازج', qty: 1, refundAmountPiasters: 1500 }],
    refundAmountPiasters: 1500,
    refundMethodLabel: 'نقدي',
    reason: 'المنتج تالف',
    approvedByLabel: 'منى',
    approvedAt: '2026-12-12T12:00:00+02:00',
  });

  it('prints an approved return with what came back and what was refunded', () => {
    const built = tryBuildReturnReceiptDocument(returnSource('approved'), context);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.document.title).toBe('إشعار مرتجع');
    expect(built.document.reference).toBe('RET-2026-0007');
    const body = built.document.body as unknown as {
      items: { name: string; qty: number; lineTotalPiasters: number }[];
      totals: { kind: string; valuePiasters: number }[];
    };
    expect(body.items[0]).toMatchObject({ qty: 1, lineTotalPiasters: 1500 });
    expect(body.totals).toEqual([{ kind: 'grand-total', label: 'المبلغ المسترد', valuePiasters: 1500 }]);
    // A return is not a tax invoice, so it carries no fiscal code.
    expect(built.document.fiscalQr).toBeUndefined();
  });

  it('refuses a pending return and says what to do next', () => {
    const built = tryBuildReturnReceiptDocument(returnSource('pending'), context);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.problem.code).toBe('return-not-approved');
    expect(built.problem.action.ar).toContain('لم يُطبع');
    expect(built.problem.action.en).toContain('Nothing was printed');
  });
});
