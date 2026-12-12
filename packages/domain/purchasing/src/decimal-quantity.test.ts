import { describe, expect, it } from 'vitest';
import { PurchaseOrder } from './aggregates';
import { PurchaseOrderLine } from './entities';

/**
 * A purchase order for a weighed delivery.
 *
 * A butcher who can sell 10.5 kg and cannot buy it is half a feature: the buying
 * side carries the same decimal quantity as the selling side, and its line total
 * is rounded by the same rule (BR-XCT-009).
 */
function approvedPo(ordered: number, pricePiasters = 4500): PurchaseOrder {
  const po = PurchaseOrder.create({
    companyId: 'company-1',
    branchId: 'branch-1',
    supplierId: 'supplier-1',
    expectedDeliveryDate: '2026-08-01T00:00:00.000Z',
    requestedByUserId: 'user-1',
  });
  po.addLine('product-meat', null, 'unit-kg', ordered, pricePiasters);
  po.submit(0);
  po.approve('manager-1');
  return po;
}

describe('a purchase order line sold by weight', () => {
  it('orders 10.5 kg and totals it with the one rounding rule', () => {
    const po = approvedPo(10.5);
    expect(po.lines[0]!.orderedQuantity).toBe(10.5);
    // 10.5 kg at 45.00 = 472.50
    expect(po.lines[0]!.lineTotalPiasters).toBe(47250);
    expect(po.totalAmountPiasters).toBe(47250);
  });

  it('rounds a weighed line half up, like a sale line', () => {
    const line = PurchaseOrderLine.create({
      purchaseOrderId: 'po-1',
      productId: 'product-1',
      variantId: null,
      unitId: 'unit-kg',
      orderedQuantity: 1.25,
      unitPricePiasters: 333,
    });
    expect(line.lineTotalPiasters).toBe(416);
  });

  it('refuses a quantity finer than a thousandth, and a price that is not whole piasters', () => {
    expect(() => approvedPo(10.5555)).toThrow(/thousandth|three decimal/);
    expect(() => approvedPo(0)).toThrow(/more than zero/);
  });

  it('records a weighed receipt as fully received', () => {
    const po = approvedPo(10.5);
    const line = po.lines[0]!;
    line.recordReceived(10.5);
    expect(line.receivedQuantity).toBe(10.5);
    expect(line.discrepancy).toBe(0);
    expect(line.isFullyReceived).toBe(true);
  });

  it('keeps the half-kilo shortfall as a discrepancy, not as a rounding error', () => {
    const po = approvedPo(10.5);
    const line = po.lines[0]!;
    line.recordReceived(10);
    expect(line.discrepancy).toBe(0.5);
    expect(line.isFullyReceived).toBe(false);
    expect(() => line.recordReceived(10.6)).toThrow(/cannot exceed/);
    expect(() => line.recordReceived(10.5001)).toThrow(/thousandth/);
  });
});
