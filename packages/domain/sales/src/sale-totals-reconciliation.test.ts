import { describe, it, expect } from 'vitest';
import { SaleTotalsReconciler } from './domain-services/sale-totals';

/**
 * Every case the totals can go wrong in, each with its own code and its own
 * sentence. Blocking cases stop the sale before anything is written; the
 * legitimate ones are absorbed with a note instead of being reported as errors.
 */
function line(overrides: Partial<{
  productVariantId: string;
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters: number;
  taxAmountPiasters: number;
  costSnapshotPiasters: number;
}> = {}) {
  return {
    productVariantId: overrides.productVariantId ?? 'v1',
    quantity: overrides.quantity ?? 1,
    unitPricePiasters: overrides.unitPricePiasters ?? 10000,
    discountAmountPiasters: overrides.discountAmountPiasters ?? 0,
    taxAmountPiasters: overrides.taxAmountPiasters ?? 0,
    costSnapshotPiasters: overrides.costSnapshotPiasters ?? 7000,
  };
}

describe('SaleTotalsReconciler', () => {
  it('accepts a sale whose figures agree', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ taxAmountPiasters: 1400 })],
      subtotalPiasters: 10000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 1400,
      grandTotalPiasters: 11400,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.issues).toHaveLength(0);
  });

  it('blocks a discount larger than the subtotal', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ discountAmountPiasters: 12000 })],
      subtotalPiasters: 10000,
      discountTotalPiasters: 12000,
      taxTotalPiasters: 0,
      grandTotalPiasters: 0,
    });
    expect(verdict.ok).toBe(false);
    const issue = verdict.issues.find((i) => i.code === 'DISCOUNT_EXCEEDS_SUBTOTAL');
    expect(issue?.severity).toBe('blocking');
    expect(issue?.message).toMatch(/larger than the items/);
  });

  it('blocks a total that would be negative', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line()],
      subtotalPiasters: 10000,
      discountTotalPiasters: 0,
      taxTotalPiasters: -12000,
      grandTotalPiasters: -2000,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.issues.map((i) => i.code)).toContain('NEGATIVE_TOTAL');
  });

  it('blocks tax that does not match the configured rate', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ taxAmountPiasters: 500 })],
      subtotalPiasters: 10000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 500,
      grandTotalPiasters: 10500,
      expectedTaxPiasters: 1400,
    });
    expect(verdict.ok).toBe(false);
    const issue = verdict.issues.find((i) => i.code === 'TAX_RATE_MISMATCH');
    expect(issue?.message).toMatch(/does not match the configured rate/);
  });

  it('absorbs a one-piaster rounding difference instead of reporting an error', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ taxAmountPiasters: 1401 })],
      subtotalPiasters: 10000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 1401,
      grandTotalPiasters: 11401,
      expectedTaxPiasters: 1400,
    });
    expect(verdict.ok).toBe(true);
    // The total comes down by the piaster the tax figure over-stated.
    expect(verdict.roundingPiasters).toBe(-1);
    expect(verdict.grandTotalPiasters).toBe(11400);
    expect(verdict.issues.find((i) => i.code === 'ROUNDING_ABSORBED')?.severity).toBe('note');
  });

  it('notes an exempt line inside a taxed sale and lets the sale through', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ taxAmountPiasters: 1400 }), line({ productVariantId: 'bread', taxAmountPiasters: 0 })],
      subtotalPiasters: 20000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 1400,
      grandTotalPiasters: 21400,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.issues.find((i) => i.code === 'EXEMPT_LINE_IN_TAXED_SALE')?.severity).toBe('note');
  });

  it('allows a zero-total giveaway', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ discountAmountPiasters: 10000 })],
      subtotalPiasters: 10000,
      discountTotalPiasters: 10000,
      taxTotalPiasters: 0,
      grandTotalPiasters: 0,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.issues.find((i) => i.code === 'ZERO_TOTAL_SALE')?.severity).toBe('note');
  });

  it('never turns an unknown cost into a hundred percent margin', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [line({ costSnapshotPiasters: 0 })],
      subtotalPiasters: 10000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 10000,
    });
    expect(verdict.ok).toBe(true);
    const note = verdict.issues.find((i) => i.code === 'UNKNOWN_COST');
    expect(note?.severity).toBe('note');
    expect(note?.message).toMatch(/margin is not counted/);
  });
});
