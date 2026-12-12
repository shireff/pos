/**
 * Margin and valuation arithmetic that cannot be fooled by an unknown cost.
 *
 * Every function here returns a discriminated result instead of a number,
 * because the interesting case is the one where the answer does not exist. A
 * caller that wants a percentage has to handle `unknown` explicitly; there is no
 * numeric path that turns a missing cost into a 100% margin, which is the defect
 * this module exists to make impossible.
 */
import { piastersForQuantity } from '@packages/shared-kernel';
import { costState } from './cost';

export interface MarginInput {
  /** Selling price in piasters. */
  readonly pricePiasters: number;
  /** Purchase cost per unit in piasters; zero means unknown (see cost.ts). */
  readonly costPiasters: number;
}

/**
 * Gross margin for one line.
 *
 * - `known`: both numbers exist. `marginPercent` is null when the price is zero,
 *   because a percentage of nothing is not zero percent — it is undefined, and
 *   printing 0% would be a claim the shop never made.
 * - `unknown`: the cost is not recorded. The amount is not reported as if it
 *   were the full selling price.
 */
export type Margin =
  | {
      readonly kind: 'known';
      readonly marginPiasters: number;
      readonly marginPercent: number | null;
    }
  | { readonly kind: 'unknown'; readonly reason: 'cost-unknown' };

/** Computes the gross margin of one line. */
export function computeGrossMargin(input: MarginInput): Margin {
  const cost = costState(input.costPiasters);
  if (cost.kind === 'unknown') return { kind: 'unknown', reason: 'cost-unknown' };

  const marginPiasters = input.pricePiasters - cost.piasters;
  const marginPercent =
    input.pricePiasters === 0 ? null : (marginPiasters / input.pricePiasters) * 100;
  return { kind: 'known', marginPiasters, marginPercent };
}

/**
 * Markup on cost: (price - cost) / cost.
 *
 * This is the calculation that divides by the cost, so it is the one that turns a
 * missing cost into an infinity or a zero. It answers `unknown` instead.
 */
export type Markup =
  | { readonly kind: 'known'; readonly markupPercent: number }
  | { readonly kind: 'unknown'; readonly reason: 'cost-unknown' };

/** Computes markup on cost for one line. */
export function computeMarkupOnCost(input: MarginInput): Markup {
  const cost = costState(input.costPiasters);
  if (cost.kind === 'unknown') return { kind: 'unknown', reason: 'cost-unknown' };
  return { kind: 'known', markupPercent: ((input.pricePiasters - cost.piasters) / cost.piasters) * 100 };
}

/** One stock line as the valuation needs it. */
export interface ValuationLine {
  readonly quantity: number;
  /** Cost per base unit in piasters; zero means unknown. */
  readonly unitCostPiasters: number;
}

/** The value of one stock line, or the reason it has none. */
export type LineValue =
  | { readonly kind: 'known'; readonly valuePiasters: number }
  | { readonly kind: 'unknown'; readonly reason: 'cost-unknown'; readonly quantity: number };

/** Values one stock line. */
export function valueStockLine(line: ValuationLine): LineValue {
  const cost = costState(line.unitCostPiasters);
  if (cost.kind === 'unknown') {
    return { kind: 'unknown', reason: 'cost-unknown', quantity: line.quantity };
  }
  // Valued with the same rule as a sale line (BR-XCT-009): a weighed quantity
  // times a cost per unit, rounded half up to the piaster.
  return { kind: 'known', valuePiasters: piastersForQuantity(line.quantity, cost.piasters) };
}

/**
 * A stock valuation that states what it could not value.
 *
 * `valuePiasters` sums only the lines whose cost is known. The unknown lines are
 * counted and their quantity totalled, so the report says "this valuation covers
 * 18 of 21 lines" instead of presenting a smaller number as the whole stock.
 */
export interface ValuationSummary {
  readonly valuePiasters: number;
  readonly valuedLineCount: number;
  readonly unknownCostLineCount: number;
  readonly unknownCostQuantity: number;
}

/** Sums stock lines without pretending an unknown cost is zero. */
export function summarizeValuation(lines: readonly ValuationLine[]): ValuationSummary {
  let valuePiasters = 0;
  let valuedLineCount = 0;
  let unknownCostLineCount = 0;
  let unknownCostQuantity = 0;

  for (const line of lines) {
    const value = valueStockLine(line);
    if (value.kind === 'known') {
      valuePiasters += value.valuePiasters;
      valuedLineCount += 1;
    } else {
      unknownCostLineCount += 1;
      unknownCostQuantity += value.quantity;
    }
  }

  return { valuePiasters, valuedLineCount, unknownCostLineCount, unknownCostQuantity };
}
