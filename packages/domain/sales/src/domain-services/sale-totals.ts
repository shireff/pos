/**
 * Sale totals reconciliation.
 *
 * A till must never reach a state where the money on the screen does not add up
 * and the only thing left to do is refuse the sale in front of a queue. So the
 * totals are checked before anything is written, every failure carries a code
 * and a sentence a cashier can act on, and the cases that are legitimate (a
 * giveaway, a mixed basket with an exempt line, a one-piaster rounding
 * difference) are absorbed deliberately instead of being reported as errors.
 */
import { piastersForQuantity } from '@packages/shared-kernel';

export type SaleTotalsIssueCode =
  | 'DISCOUNT_EXCEEDS_SUBTOTAL'
  | 'LINE_TOTALS_DO_NOT_ADD_UP'
  | 'NEGATIVE_TOTAL'
  | 'TAX_RATE_MISMATCH'
  | 'ROUNDING_ABSORBED'
  | 'EXEMPT_LINE_IN_TAXED_SALE'
  | 'ZERO_TOTAL_SALE'
  | 'UNKNOWN_COST';

export interface SaleTotalsLineInput {
  productVariantId: string;
  /** A decimal measured to a thousandth; the line total is rounded by BR-XCT-009. */
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters: number;
  taxAmountPiasters: number;
  costSnapshotPiasters: number;
}

export interface SaleTotalsInput {
  lines: ReadonlyArray<SaleTotalsLineInput>;
  subtotalPiasters: number;
  discountTotalPiasters: number;
  taxTotalPiasters: number;
  grandTotalPiasters: number;
  /**
   * What the configured tax rate says the tax should be. Undefined when no tax
   * rate is configured, in which case the invoice's own tax is the only figure
   * there is and there is nothing to disagree with.
   */
  expectedTaxPiasters?: number;
}

export interface SaleTotalsIssue {
  code: SaleTotalsIssueCode;
  /** Blocking issues stop the sale; notes are recorded and the sale proceeds. */
  severity: 'blocking' | 'note';
  field: 'discount' | 'total' | 'tax' | 'cost' | 'line';
  /** Plain words for the person at the counter. */
  message: string;
  detail: Record<string, number | string>;
}

export interface SaleTotalsVerdict {
  ok: boolean;
  issues: SaleTotalsIssue[];
  /** The total to write, after absorbing a rounding difference. */
  grandTotalPiasters: number;
  /** Piasters added to (or removed from) the total to absorb rounding. */
  roundingPiasters: number;
}

export class SaleTotalsReconciler {
  public static reconcile(input: SaleTotalsInput): SaleTotalsVerdict {
    const issues: SaleTotalsIssue[] = [];
    let grandTotal = input.grandTotalPiasters;
    let roundingPiasters = 0;

    const taxable = input.subtotalPiasters - input.discountTotalPiasters;

    // The items must add up to the subtotal the bill states, under the one
    // rounding rule. This is the guard that stops a caller from multiplying
    // quantity by price its own way and producing a receipt that disagrees with
    // the ledger by a piaster: with a decimal quantity that arithmetic is no
    // longer exact, so it has to be done once, in one place.
    const linesTotalPiasters = input.lines.reduce(
      (sum, line) => sum + piastersForQuantity(line.quantity, line.unitPricePiasters),
      0,
    );
    if (linesTotalPiasters !== input.subtotalPiasters) {
      issues.push({
        code: 'LINE_TOTALS_DO_NOT_ADD_UP',
        severity: 'blocking',
        field: 'line',
        message: `The items add up to ${linesTotalPiasters} piasters but the bill states ${input.subtotalPiasters}. Recalculate the line totals.`,
        detail: {
          linesTotalPiasters,
          subtotalPiasters: input.subtotalPiasters,
        },
      });
    }

    if (input.discountTotalPiasters > input.subtotalPiasters) {
      issues.push({
        code: 'DISCOUNT_EXCEEDS_SUBTOTAL',
        severity: 'blocking',
        field: 'discount',
        message: `The discount (${input.discountTotalPiasters} piasters) is larger than the items (${input.subtotalPiasters} piasters). Reduce the discount.`,
        detail: {
          discountPiasters: input.discountTotalPiasters,
          subtotalPiasters: input.subtotalPiasters,
        },
      });
    }

    if (taxable + input.taxTotalPiasters < 0 || grandTotal < 0) {
      issues.push({
        code: 'NEGATIVE_TOTAL',
        severity: 'blocking',
        field: 'total',
        message: `The bill comes out at ${grandTotal} piasters, which cannot be charged. Check the discount and the tax.`,
        detail: {
          grandTotalPiasters: grandTotal,
          taxablePiasters: taxable,
          taxPiasters: input.taxTotalPiasters,
        },
      });
    }

    if (input.expectedTaxPiasters !== undefined) {
      const difference = input.taxTotalPiasters - input.expectedTaxPiasters;
      if (Math.abs(difference) === 1) {
        // A single piaster is rounding on a per-line basis, not a wrong rate:
        // the total absorbs it so the bill agrees with the tax on it.
        const absorbed = -difference;
        grandTotal += absorbed;
        roundingPiasters = absorbed;
        issues.push({
          code: 'ROUNDING_ABSORBED',
          severity: 'note',
          field: 'tax',
          message: 'One piaster of rounding was absorbed into the total.',
          detail: { differencePiasters: difference, expectedTaxPiasters: input.expectedTaxPiasters },
        });
      } else if (difference !== 0) {
        issues.push({
          code: 'TAX_RATE_MISMATCH',
          severity: 'blocking',
          field: 'tax',
          message: `The tax on the bill (${input.taxTotalPiasters} piasters) does not match the configured rate for ${taxable} piasters of taxable sales (${input.expectedTaxPiasters} piasters). Recalculate the tax.`,
          detail: {
            taxPiasters: input.taxTotalPiasters,
            expectedTaxPiasters: input.expectedTaxPiasters,
            taxablePiasters: taxable,
          },
        });
      }
    }

    if (input.taxTotalPiasters > 0) {
      const exemptLines = input.lines.filter((l) => l.taxAmountPiasters === 0);
      if (exemptLines.length > 0) {
        issues.push({
          code: 'EXEMPT_LINE_IN_TAXED_SALE',
          severity: 'note',
          field: 'line',
          message: `${exemptLines.length} line(s) carry no tax while the rest of the bill does. That is fine for exempt goods; it is shown on the tax report as exempt.`,
          detail: {
            exemptLines: exemptLines.length,
            lines: input.lines.length,
          },
        });
      }
    }

    if (grandTotal === 0) {
      // A giveaway is a real transaction: it has stock, a customer and a receipt.
      issues.push({
        code: 'ZERO_TOTAL_SALE',
        severity: 'note',
        field: 'total',
        message: 'This bill totals zero. It is recorded as a giveaway and no payment is taken.',
        detail: { lines: input.lines.length },
      });
    }

    const unknownCostLines = input.lines.filter((l) => l.costSnapshotPiasters <= 0);
    if (unknownCostLines.length > 0) {
      issues.push({
        code: 'UNKNOWN_COST',
        severity: 'note',
        field: 'cost',
        message: `${unknownCostLines.length} line(s) have no known cost, so their margin is not counted rather than shown as 100%.`,
        detail: { lines: unknownCostLines.length },
      });
    }

    return {
      ok: !issues.some((i) => i.severity === 'blocking'),
      issues,
      grandTotalPiasters: grandTotal,
      roundingPiasters,
    };
  }
}
