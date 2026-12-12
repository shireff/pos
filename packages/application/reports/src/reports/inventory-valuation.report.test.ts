import { describe, expect, it } from 'vitest';
import { InventoryValuationReport } from './inventory-valuation.report';

/**
 * The valuation must not present a stock it could not value as the whole stock.
 *
 * A menu imported with blank purchase prices leaves those items at a cost of
 * zero. If the report multiplies quantity by that zero and totals it, the shop's
 * stock is understated with nothing on the page to explain why.
 */
describe('inventory valuation with unknown costs', () => {
  const repo = (snapshots: Array<Record<string, unknown>>) =>
    ({
      findByCompanyWarehouseDate: async () => snapshots,
    }) as never;

  it('excludes unknown-cost lines from the total and counts them', async () => {
    const report = new InventoryValuationReport(
      repo([
        { productId: 'p1', variantId: 'v1', batchId: null, quantityOnHand: 4, costPricePiasters: 1500, totalValuePiasters: 6000 },
        { productId: 'p2', variantId: 'v2', batchId: null, quantityOnHand: 9, costPricePiasters: 0, totalValuePiasters: 0 },
      ]),
    );

    const result = await report.execute({ companyId: 'c1', date: '2026-12-12' });

    expect(result.totalPortfolioValue).toBe(6000);
    expect(result.valuedLineCount).toBe(1);
    expect(result.unknownCostLineCount).toBe(1);
    expect(result.unknownCostQuantity).toBe(9);
    expect(result.items[1]).toMatchObject({ productId: 'p2', knownCost: false });
  });

  it('states that every line is valued when no cost is missing', async () => {
    const report = new InventoryValuationReport(
      repo([
        { productId: 'p1', variantId: 'v1', batchId: null, quantityOnHand: 2, costPricePiasters: 500, totalValuePiasters: 1000 },
      ]),
    );

    const result = await report.execute({ companyId: 'c1', date: '2026-12-12' });

    expect(result).toMatchObject({
      totalPortfolioValue: 1000,
      valuedLineCount: 1,
      unknownCostLineCount: 0,
      unknownCostQuantity: 0,
    });
  });
});
