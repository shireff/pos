import { describe, expect, it } from 'vitest';
import {
  MAX_QUANTITY,
  fromQuantityMilli,
  isPositiveQuantity,
  isQuantity,
  normaliseQuantity,
  piastersForQuantity,
  sumQuantities,
  sumQuantityMilli,
  toQuantityMilli,
} from './quantity';

describe('a quantity is a decimal measured to a thousandth', () => {
  it('reads a weight, a volume and a count as whole thousandths', () => {
    expect(toQuantityMilli(1.25)).toBe(1250);
    expect(toQuantityMilli(12.48)).toBe(12480);
    expect(toQuantityMilli(0.001)).toBe(1);
    expect(toQuantityMilli(2)).toBe(2000);
    expect(toQuantityMilli(0.5)).toBe(500);
  });

  it('refuses a quantity finer than the system stores, instead of shaving it', () => {
    expect(() => toQuantityMilli(1.2345)).toThrow(/thousandth/);
    expect(() => toQuantityMilli(0.0001)).toThrow(/thousandth/);
  });

  it('refuses a value that is not a number, or is larger than one line can carry', () => {
    expect(() => toQuantityMilli(Number.NaN)).toThrow(/finite/);
    expect(() => toQuantityMilli(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => toQuantityMilli(MAX_QUANTITY + 1)).toThrow(/beyond/);
  });

  it('reads whole thousandths back as the decimal a person sees', () => {
    expect(fromQuantityMilli(1250)).toBe(1.25);
    expect(fromQuantityMilli(12480)).toBe(12.48);
    expect(fromQuantityMilli(2000)).toBe(2);
    expect(fromQuantityMilli(1)).toBe(0.001);
  });

  it('tells a quantity from something that only looks like one', () => {
    expect(isQuantity(1.25)).toBe(true);
    expect(isQuantity(1.234)).toBe(true);
    expect(isQuantity(1.2345)).toBe(false);
    expect(isQuantity('1.25')).toBe(false);
    expect(isQuantity(Number.NaN)).toBe(false);
    expect(isPositiveQuantity(0)).toBe(false);
    expect(isPositiveQuantity(-1)).toBe(false);
    expect(isPositiveQuantity(0.25)).toBe(true);
  });

  it('rounds a value that came out of arithmetic back to a thousandth', () => {
    expect(normaliseQuantity(1.2500000000000002)).toBe(1.25);
    expect(normaliseQuantity(12.479999999999999)).toBe(12.48);
  });
});

describe('the rounding rule for a line total', () => {
  it('multiplies a weight by a price per unit and rounds to the nearest piaster', () => {
    // 1.25 kg at 3.33 a kilo is 4.1625: a quarter of a piaster rounds down.
    expect(piastersForQuantity(1.25, 333)).toBe(416);
    // 12.480 litres at 16.00 a litre is exactly 199.68.
    expect(piastersForQuantity(12.48, 1600)).toBe(19968);
    // A whole count is unchanged: this rule must not move the price of a can.
    expect(piastersForQuantity(3, 750)).toBe(2250);
  });

  it('rounds a half up, away from zero, so a charge and its refund agree', () => {
    // Half a piaster rounds up to one.
    expect(piastersForQuantity(0.5, 1)).toBe(1);
    // One and a half piasters rounds up to two.
    expect(piastersForQuantity(0.5, 3)).toBe(2);
    // The same figures below zero round away from zero, not toward it.
    expect(piastersForQuantity(-0.5, 1)).toBe(-1);
    expect(piastersForQuantity(-1.25, 333)).toBe(-416);
  });

  it('is decided by integers, not by binary floating point', () => {
    // 0.1 × 3 in floats is 0.30000000000000004 piasters, which a naive
    // Math.round would also turn into 0 — but 0.29 × 100 is 28.999999999999996
    // in floats and 29 piasters under this rule.
    expect(piastersForQuantity(0.29, 100)).toBe(29);
    expect(piastersForQuantity(0.1, 3)).toBe(0);
    expect(piastersForQuantity(1.005, 1000)).toBe(1005);
  });

  it('refuses a unit price that is not whole piasters', () => {
    expect(() => piastersForQuantity(1.25, 333.5)).toThrow(/whole number of piasters/);
  });
});

describe('stock quantities add up exactly', () => {
  it('sums decimals without float drift', () => {
    expect(sumQuantities([0.1, 0.2])).toBe(0.3);
    expect(sumQuantities([0.1, 0.1, 0.1])).toBe(0.3);
    expect(sumQuantities([1.25, 12.48])).toBe(13.73);
  });

  it('keeps a running balance in thousandths, which is never rounded', () => {
    expect(sumQuantityMilli([10, -1.25])).toBe(8750);
    expect(sumQuantityMilli([0.001, 0.001, -0.002])).toBe(0);
  });
});
