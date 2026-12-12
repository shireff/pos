/**
 * How much of something — not how much money.
 *
 * Money in this system is integer piasters (BR-XCT-008). A quantity is not a
 * money figure and cannot be one: a butcher sells 1.25 kg, a fuel station
 * 12.480 litres, a grocery weighs produce, and none of those are whole units.
 * A quantity is therefore a decimal, kept to thousandths, and there is exactly
 * one place where it turns into money: `piastersForQuantity`.
 *
 * THE ROUNDING RULE (BR-XCT-009)
 *
 * A line total is `quantity × unit price`, rounded to the nearest piaster with a
 * half rounded up, away from zero. It is computed on whole thousandths — never
 * on a float — so the same basket totals the same on the till, on the paper, in
 * the ledger and in every report. One function, called by all of them, is the
 * only way to keep that promise; four copies of `qty * price` would not be.
 *
 * Stock on hand is never rounded. It is summed in whole thousandths and turned
 * into a decimal only when it is shown, because a rounded balance would stop
 * agreeing with the movements that produced it.
 *
 * Why thousandths and not "any float": a quantity finer than a thousandth of a
 * unit is not something a shop can weigh, price or hand over, and letting one in
 * would make every total depend on binary rounding. The boundary refuses it
 * rather than quietly shaving it.
 */

/** How many thousandths make one unit. */
export const QUANTITY_SCALE = 1000;

/** Decimal places a quantity may carry. */
export const QUANTITY_DECIMALS = 3;

/**
 * The largest quantity a single line or movement may carry.
 *
 * Not a business limit: it keeps `quantity × price` inside the integers a
 * JavaScript number can hold exactly, which is what makes the rounding rule
 * true rather than approximately true.
 */
export const MAX_QUANTITY = 1_000_000;

/** Float slack allowed when reading a decimal back as whole thousandths. */
const SCALED_TOLERANCE = 1e-6;

/**
 * A quantity as a whole number of thousandths: 1.25 → 1250, 12.48 → 12480.
 *
 * Throws on a value that is not a finite number, is absurdly large, or is finer
 * than a thousandth. Callers that accept a quantity from a person or from the
 * network should validate first (`isQuantity`) so the refusal names the field
 * instead of arriving as an exception from deep inside a total.
 */
export function toQuantityMilli(quantity: number): number {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
    throw new Error(`A quantity must be a finite number, not ${String(quantity)}`);
  }
  if (Math.abs(quantity) > MAX_QUANTITY) {
    throw new Error(
      `A quantity of ${quantity} is beyond what one line can carry (${MAX_QUANTITY} at most)`,
    );
  }
  const scaled = quantity * QUANTITY_SCALE;
  const milli = Math.round(scaled);
  if (Math.abs(scaled - milli) > SCALED_TOLERANCE) {
    throw new Error(
      `A quantity is measured to a thousandth of a unit: ${quantity} is finer than that`,
    );
  }
  return milli;
}

/** Whole thousandths back to the decimal a person reads: 1250 → 1.25. */
export function fromQuantityMilli(milli: number): number {
  if (!Number.isSafeInteger(milli)) {
    throw new Error(`A quantity in thousandths must be a whole number, not ${milli}`);
  }
  return Number((milli / QUANTITY_SCALE).toFixed(QUANTITY_DECIMALS));
}

/**
 * Whether a value is a quantity this system accepts: finite, at most three
 * decimals, and not finer than a thousandth.
 */
export function isQuantity(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (Math.abs(value) > MAX_QUANTITY) return false;
  const scaled = value * QUANTITY_SCALE;
  return Math.abs(scaled - Math.round(scaled)) <= SCALED_TOLERANCE;
}

/** Whether a value is a quantity strictly above zero — what a sale line needs. */
export function isPositiveQuantity(value: unknown): value is number {
  return isQuantity(value) && (value as number) > 0;
}

/**
 * A quantity rounded to whole thousandths.
 *
 * Used where a value has been through arithmetic (a converted unit, a summed
 * balance) and needs to come back to the precision the system stores. Input that
 * is already a quantity comes back unchanged.
 */
export function normaliseQuantity(quantity: number): number {
  return fromQuantityMilli(toQuantityMilli(quantity));
}

/** Adds quantities exactly, in thousandths, so 0.1 + 0.2 is 0.3 and not a float. */
export function sumQuantities(values: readonly number[]): number {
  let milli = 0;
  for (const value of values) milli += toQuantityMilli(value);
  return fromQuantityMilli(milli);
}

/** The same sum, kept in thousandths, for a running balance that is never rounded. */
export function sumQuantityMilli(values: readonly number[]): number {
  let milli = 0;
  for (const value of values) milli += toQuantityMilli(value);
  return milli;
}

/**
 * What a quantity costs at a price per unit, in whole piasters — the one place
 * the rounding rule lives.
 *
 * `1.25 × 333 piasters` is 416.25 piasters and becomes 416 (a half rounds up, a
 * quarter rounds down); `12.480 × 1600` is exactly 19968. Computed on the whole
 * thousandths of the quantity times the whole piasters of the price, so the
 * decision is made by integers.
 */
export function piastersForQuantity(quantity: number, piastersPerUnit: number): number {
  if (!Number.isSafeInteger(piastersPerUnit)) {
    throw new Error(`A price per unit must be a whole number of piasters, not ${piastersPerUnit}`);
  }
  const milliPiasters = toQuantityMilli(quantity) * piastersPerUnit;
  if (!Number.isSafeInteger(milliPiasters)) {
    throw new Error(
      `A quantity of ${quantity} at ${piastersPerUnit} piasters is too large to total exactly`,
    );
  }
  return roundHalfUp(milliPiasters, QUANTITY_SCALE);
}

/** Integer division rounding a half away from zero, so a refund and a charge agree. */
function roundHalfUp(numerator: number, denominator: number): number {
  const negative = numerator < 0;
  const abs = Math.abs(numerator);
  const rounded = Math.floor((abs + denominator / 2) / denominator);
  return negative ? -rounded : rounded;
}
