import { describe, expect, it } from 'vitest';
import { costState, isCostKnown } from './cost';
import {
  computeGrossMargin,
  computeMarkupOnCost,
  summarizeValuation,
  valueStockLine,
} from './margin';

/**
 * A cost of zero is unknown, not free.
 *
 * These tests exist because the defect they describe is invisible for weeks: a
 * margin report that treats a missing purchase price as zero prints a 100%
 * margin, and nothing on the report says a number is missing. Each test names
 * the wrong answer it refuses.
 */
describe('a cost of zero means unknown', () => {
  it('treats a stored zero as unknown rather than as a real cost', () => {
    expect(isCostKnown(0)).toBe(false);
    expect(costState(0)).toEqual({ kind: 'unknown', reason: 'not-recorded' });
  });

  it('treats any positive cost as known', () => {
    expect(isCostKnown(1)).toBe(true);
    expect(costState(2500)).toEqual({ kind: 'known', piasters: 2500 });
  });

  it('refuses a negative cost instead of reporting it as unknown data', () => {
    expect(() => isCostKnown(-1)).toThrow(/cannot be negative/);
    expect(() => isCostKnown(Number.NaN)).toThrow(/finite/);
  });
});

describe('gross margin', () => {
  it('reports an unknown cost as unknown, never as a hundred percent', () => {
    const margin = computeGrossMargin({ pricePiasters: 10000, costPiasters: 0 });

    expect(margin.kind).toBe('unknown');
    // The wrong answer this pins: (10000 - 0) / 10000 = 100%.
    expect(margin).not.toMatchObject({ marginPercent: 100 });
    expect(margin).not.toMatchObject({ marginPiasters: 10000 });
  });

  it('computes the margin when the cost is known', () => {
    const margin = computeGrossMargin({ pricePiasters: 10000, costPiasters: 4000 });

    expect(margin).toEqual({ kind: 'known', marginPiasters: 6000, marginPercent: 60 });
  });

  it('keeps a loss visible instead of clamping it to zero', () => {
    const margin = computeGrossMargin({ pricePiasters: 3000, costPiasters: 5000 });

    expect(margin).toMatchObject({ kind: 'known', marginPiasters: -2000 });
    // (3000 - 5000) / 3000 = -66.67%, kept negative rather than clamped to 0.
    expect((margin as { marginPercent: number }).marginPercent).toBeCloseTo(-66.6667, 3);
  });

  it('does not invent a percentage when the price is zero', () => {
    const margin = computeGrossMargin({ pricePiasters: 0, costPiasters: 500 });

    expect(margin).toEqual({ kind: 'known', marginPiasters: -500, marginPercent: null });
  });
});

describe('markup on cost', () => {
  it('answers unknown rather than dividing by a cost nobody recorded', () => {
    const markup = computeMarkupOnCost({ pricePiasters: 10000, costPiasters: 0 });

    expect(markup.kind).toBe('unknown');
    // A naive implementation returns Infinity here, which prints as "∞%" or
    // "Infinity" on a report a shopkeeper is meant to read.
    expect(markup).not.toHaveProperty('markupPercent');
  });

  it('computes markup when the cost is known', () => {
    expect(computeMarkupOnCost({ pricePiasters: 10000, costPiasters: 4000 })).toEqual({
      kind: 'known',
      markupPercent: 150,
    });
  });
});

describe('stock valuation', () => {
  it('does not value a line whose cost is unknown', () => {
    expect(valueStockLine({ quantity: 5, unitCostPiasters: 0 })).toEqual({
      kind: 'unknown',
      reason: 'cost-unknown',
      quantity: 5,
    });
  });

  it('sums only the known lines and states how much it could not value', () => {
    const summary = summarizeValuation([
      { quantity: 2, unitCostPiasters: 1500 },
      { quantity: 5, unitCostPiasters: 0 },
      { quantity: 3, unitCostPiasters: 1000 },
    ]);

    expect(summary).toEqual({
      valuePiasters: 3000 + 3000,
      valuedLineCount: 2,
      unknownCostLineCount: 1,
      unknownCostQuantity: 5,
    });
    // The wrong answer this pins is a report that presents 6000 as the value of
    // all three lines, with five units silently valued at nothing: the counts
    // below are what make the shortfall visible instead.
    expect(summary.unknownCostLineCount).toBe(1);
    expect(summary.valuedLineCount).toBe(2);
  });
});
