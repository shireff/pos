import { describe, it, expect } from 'vitest';
import { aggregateOrders, tenderTotal } from './rollups/sales-totals';

/**
 * Change leaves the drawer.
 *
 * The customer's note goes in and the change comes back out, so the drawer
 * holds the total, not the tender. If the rollup counted the tender, every shift
 * with change in it would close short by exactly the change it gave.
 */
describe('sales totals with change', () => {
  it('counts only the money that stayed in the drawer', () => {
    const totals = aggregateOrders([
      {
        id: 'o1',
        grandTotalPiasters: 8750,
        taxTotalPiasters: 0,
        discountTotalPiasters: 0,
        changePiasters: 1250,
        payments: [{ tenderType: 'cash', amountPiasters: 10000 }],
      },
    ]);
    expect(totals.revenuePiasters).toBe(8750);
    expect(tenderTotal(totals, 'cash')).toBe(8750);
  });

  it('leaves an exact tender untouched', () => {
    const totals = aggregateOrders([
      {
        id: 'o2',
        grandTotalPiasters: 8750,
        taxTotalPiasters: 0,
        discountTotalPiasters: 0,
        payments: [{ tenderType: 'cash', amountPiasters: 8750 }],
      },
    ]);
    expect(tenderTotal(totals, 'cash')).toBe(8750);
  });

  it('takes change out of cash even when part of the bill was paid by card', () => {
    const totals = aggregateOrders([
      {
        id: 'o3',
        grandTotalPiasters: 8750,
        taxTotalPiasters: 0,
        discountTotalPiasters: 0,
        changePiasters: 1000,
        payments: [
          { tenderType: 'cash', amountPiasters: 6000 },
          { tenderType: 'card', amountPiasters: 3750 },
        ],
      },
    ]);
    expect(tenderTotal(totals, 'cash')).toBe(5000);
    expect(tenderTotal(totals, 'card')).toBe(3750);
  });
});
