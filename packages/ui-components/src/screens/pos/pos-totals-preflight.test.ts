/**
 * The register's totals pre-flight (Printing.md §1.4).
 *
 * The screen derives its total as `Math.max(0, subtotal - discount)`, which used
 * to print a receipt showing a 15.00 discount on a 10.00 basket and a total of
 * 0.00, with nothing to tell the cashier. These are the screen's own figures, so
 * the case is pinned where the screen's behaviour can be read without a DOM.
 */
import { describe, expect, it } from 'vitest';
import { checkInvoiceTotals } from '@packages/domain-printing';

/** The register's derivation, copied from PosScreen. */
const registerFigures = (subtotalPiasters: number, discountPiasters: number) => ({
  subtotalPiasters,
  discountPiasters,
  taxPiasters: 0,
  grandTotalPiasters: Math.max(0, subtotalPiasters - discountPiasters),
});

describe('register pre-flight', () => {
  it('passes an ordinary basket', () => {
    const check = checkInvoiceTotals(registerFigures(7750, 250));
    expect(check.ok).toBe(true);
  });

  it('refuses a discount larger than the basket instead of printing a total of zero', () => {
    // 10.00 of goods, 15.00 discount: the clamp hides the negative, and the
    // receipt used to print anyway.
    const check = checkInvoiceTotals(registerFigures(1000, 1500));
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.problem.code).toBe('discount-exceeds-subtotal');
      expect(check.problem.action.ar).toContain('لم يُطبع');
    }
  });

  it('passes a zero-total sale, so a giveaway is not blocked at the counter', () => {
    expect(checkInvoiceTotals(registerFigures(0, 0)).ok).toBe(true);
  });
});
