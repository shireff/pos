import { describe, it, expect } from 'vitest';
import { Order } from './aggregates';
import { TenderValidator } from './domain-services';

/**
 * Cash over-tender and change.
 *
 * A till exists to take a note larger than the bill and hand back the
 * difference. Before this rule the aggregate required the tender sum to equal
 * the total exactly, so the most common counter interaction in a cash economy
 * was refused by the domain and then again by the API.
 */
function sale(payments: Array<{ tenderType: 'cash' | 'card'; amountPiasters: number }>) {
  return Order.complete({
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    customerId: null,
    clientTxnId: 'txn-change',
    shiftSessionId: 's1',
    subtotalPiasters: 8750,
    discountTotalPiasters: 0,
    taxTotalPiasters: 0,
    grandTotalPiasters: 8750,
    lines: [
      {
        productVariantId: 'v1',
        batchId: null,
        quantity: 1,
        unitPricePiasters: 8750,
        discountAmountPiasters: 0,
        taxAmountPiasters: 0,
        costSnapshotPiasters: 0,
      },
    ],
    payments: payments.map((p) => ({ ...p, providerReference: null })),
  });
}

describe('cash over-tender and change', () => {
  it('accepts a 100 note for an 87.50 bill and records 12.50 change', () => {
    const order = sale([{ tenderType: 'cash', amountPiasters: 10000 }]);
    expect(order.grandTotalPiasters).toBe(8750);
    expect(order.tenderedPiasters).toBe(10000);
    expect(order.changePiasters).toBe(1250);
  });

  it('records no change for an exact cash tender', () => {
    const order = sale([{ tenderType: 'cash', amountPiasters: 8750 }]);
    expect(order.changePiasters).toBe(0);
    expect(order.tenderedPiasters).toBe(8750);
  });

  it('refuses a tender short of the bill', () => {
    expect(() => sale([{ tenderType: 'cash', amountPiasters: 8000 }])).toThrow(/short/);
  });

  it('refuses a card charge above the bill, because the shop cannot hand it back', () => {
    expect(() => sale([{ tenderType: 'card', amountPiasters: 10000 }])).toThrow(/Non-cash/);
  });

  it('allows change out of the cash part of a split tender', () => {
    const order = sale([
      { tenderType: 'cash', amountPiasters: 6000 },
      { tenderType: 'card', amountPiasters: 3750 },
    ]);
    expect(order.changePiasters).toBe(1000);
  });

  it('refuses a split tender whose card part alone exceeds the bill', () => {
    expect(() =>
      sale([
        { tenderType: 'cash', amountPiasters: 1000 },
        { tenderType: 'card', amountPiasters: 9000 },
      ]),
    ).toThrow(/Non-cash/);
  });
});

describe('TenderValidator', () => {
  it('reports the change owed without throwing', () => {
    expect(TenderValidator.change([{ tenderType: 'cash', amountPiasters: 10000 }], 8750)).toBe(1250);
    expect(TenderValidator.change([{ tenderType: 'cash', amountPiasters: 8750 }], 8750)).toBe(0);
  });

  it('rejects an empty tender set and a zero tender', () => {
    expect(TenderValidator.validate([], 1000).isFail()).toBe(true);
    expect(TenderValidator.validate([{ tenderType: 'cash', amountPiasters: 0 }], 1000).isFail()).toBe(
      true,
    );
  });

  it('accepts cash over-tender', () => {
    expect(TenderValidator.validate([{ tenderType: 'cash', amountPiasters: 5000 }], 1000).isOk()).toBe(
      true,
    );
  });
});
