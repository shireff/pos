/**
 * What a cost of zero means (Business_Rules.md, Catalog).
 *
 * A shop that imports a menu often does not know the purchase price of an item
 * it already stocks: the item exists, the sheet only lists what is new. Writing
 * "0" for those items is therefore the normal case, not an error, and it must
 * not be read as "this item is free".
 *
 * So the catalog treats a zero cost as **unknown**, and every consumer of the
 * cost has to carry that distinction instead of doing arithmetic on it. The
 * failure this prevents is the quiet one: a margin report that divides
 * (price - 0) / price and proudly reports a 100% margin for every item whose
 * cost nobody filled in, months after the import, with nothing on the report to
 * suggest a number is missing.
 *
 * The rule lives here, in one function, so a caller cannot decide for itself
 * that zero is a real cost.
 */

/** The value the system stores for a cost it does not know. */
export const UNKNOWN_COST_PIASTERS = 0;

/**
 * Whether a stored cost is a real cost.
 *
 * Zero is unknown. A negative cost is not a thing a shop can have and is a
 * programming error, not data, so it throws rather than quietly becoming
 * "unknown" and hiding the bug.
 */
export function isCostKnown(costPiasters: number): boolean {
  if (!Number.isFinite(costPiasters)) {
    throw new Error(`isCostKnown: cost must be a finite number of piasters, got ${costPiasters}`);
  }
  if (costPiasters < 0) {
    throw new Error(`isCostKnown: cost cannot be negative, got ${costPiasters}`);
  }
  return costPiasters > UNKNOWN_COST_PIASTERS;
}

/** The state of a cost, so a caller has to say which case it is handling. */
export type CostState =
  | { readonly kind: 'known'; readonly piasters: number }
  | { readonly kind: 'unknown'; readonly reason: 'not-recorded' };

/** Classifies a stored cost. */
export function costState(costPiasters: number): CostState {
  return isCostKnown(costPiasters)
    ? { kind: 'known', piasters: costPiasters }
    : { kind: 'unknown', reason: 'not-recorded' };
}
