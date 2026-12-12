import { describe, expect, it } from 'vitest';
import { OrderLine } from './entities';
import { Order } from './aggregates';
import { SaleTotalsReconciler } from './domain-services/sale-totals';
import {
  addLine,
  createOpenInvoice,
  setLineQuantity,
  totalsOf,
  summarize,
} from './aggregates/open-invoice';

/**
 * A weighed line, end to end inside the domain.
 *
 * The point of these cases is not that 1.25 × 333 is 416.25; it is that the till,
 * the sale and the reconciliation all reach 416 the same way, so a shop that
 * sells by weight has one answer to what the customer owes (BR-XCT-009).
 */
const weighedLine = (overrides: Partial<Parameters<typeof OrderLine.create>[0]> = {}) => ({
  orderId: 'order-1',
  productVariantId: 'variant-meat',
  batchId: null,
  quantity: 1.25,
  unitPricePiasters: 333,
  discountAmountPiasters: 0,
  taxAmountPiasters: 0,
  costSnapshotPiasters: 250,
  ...overrides,
});

describe('a sale line sold by weight', () => {
  it('totals a decimal quantity with the rounding rule, not with a float', () => {
    const line = OrderLine.create(weighedLine());
    expect(line.quantity).toBe(1.25);
    // 1.25 kg at 3.33 = 4.1625 → 416 piasters.
    expect(line.lineTotalPiasters).toBe(416);
  });

  it('refuses a quantity finer than a thousandth instead of shaving it', () => {
    expect(() => OrderLine.create(weighedLine({ quantity: 1.2345 }))).toThrow(/thousandth/);
    expect(() => OrderLine.create(weighedLine({ quantity: 0 }))).toThrow(/more than zero/);
  });

  it('measures a discount against the rounded line value', () => {
    // The line is 416 piasters, so a 417-piaster discount is more than the line.
    expect(() =>
      OrderLine.create(weighedLine({ discountAmountPiasters: 417 })),
    ).toThrow(/Discount cannot exceed/);
    expect(OrderLine.create(weighedLine({ discountAmountPiasters: 416 })).lineTotalPiasters).toBe(0);
  });

  it('carries the decimal onto a completed sale without touching the money', () => {
    const order = Order.complete({
      companyId: 'company-1',
      branchId: 'branch-1',
      cashierId: 'cashier-1',
      customerId: null,
      clientTxnId: 'txn-1',
      shiftSessionId: 'shift-1',
      subtotalPiasters: 416,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 416,
      lines: [weighedLine()],
      payments: [{ tenderType: 'cash', amountPiasters: 416, providerReference: null }],
    });
    expect(order.lines[0]!.quantity).toBe(1.25);
    expect(order.lines[0]!.lineTotalPiasters).toBe(416);
  });
});

describe('the reconciliation of a weighed basket', () => {
  it('accepts a subtotal that is the sum of the rounded line totals', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [
        {
          productVariantId: 'variant-meat',
          quantity: 1.25,
          unitPricePiasters: 333,
          discountAmountPiasters: 0,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 250,
        },
        {
          productVariantId: 'variant-fuel',
          quantity: 12.48,
          unitPricePiasters: 1600,
          discountAmountPiasters: 0,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 1400,
        },
      ],
      // 416 + 19968
      subtotalPiasters: 20384,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 20384,
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.issues).toHaveLength(0);
  });

  it('blocks a subtotal that does not match the lines, so a raw multiply cannot slip through', () => {
    const verdict = SaleTotalsReconciler.reconcile({
      lines: [
        {
          productVariantId: 'variant-meat',
          quantity: 1.25,
          unitPricePiasters: 333,
          discountAmountPiasters: 0,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 250,
        },
      ],
      // 416.25 rounded down by hand, as a caller multiplying raw would get.
      subtotalPiasters: 415,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 415,
    });
    expect(verdict.ok).toBe(false);
    const issue = verdict.issues.find((i) => i.code === 'LINE_TOTALS_DO_NOT_ADD_UP');
    expect(issue?.severity).toBe('blocking');
    expect(issue?.message).toMatch(/416/);
  });
});

describe('the till holds a weighed line', () => {
  const invoice = () => createOpenInvoice({ branchId: 'branch-1', cashierId: 'cashier-1' });

  it('takes 1.25 kg from the cashier and shows the same total the sale will charge', () => {
    const basket = addLine(invoice(), {
      productVariantId: 'variant-meat',
      productId: 'product-meat',
      name: 'لحمة بلدي',
      unitPricePiasters: 333,
      quantity: 1.25,
    });
    expect(basket.lines[0]!.quantity).toBe(1.25);
    expect(totalsOf(basket).subtotalPiasters).toBe(416);
    expect(totalsOf(basket).quantityCount).toBe(1.25);
  });

  it('adds two weighings of the same item exactly', () => {
    const once = addLine(invoice(), {
      productVariantId: 'variant-meat',
      productId: 'product-meat',
      name: 'لحمة بلدي',
      unitPricePiasters: 333,
      quantity: 0.1,
    });
    const twice = addLine(once, {
      productVariantId: 'variant-meat',
      productId: 'product-meat',
      name: 'لحمة بلدي',
      unitPricePiasters: 333,
      quantity: 0.2,
    });
    // Not 0.30000000000000004: the paper has to read 0.3 kg.
    expect(twice.lines[0]!.quantity).toBe(0.3);
  });

  it('sets a typed quantity to a decimal and leaves a bad entry alone', () => {
    const basket = addLine(invoice(), {
      productVariantId: 'variant-meat',
      productId: 'product-meat',
      name: 'لحمة بلدي',
      unitPricePiasters: 333,
      quantity: 1,
    });
    const key = basket.lines[0]!.key;
    expect(setLineQuantity(basket, key, 1.25).lines[0]!.quantity).toBe(1.25);
    expect(setLineQuantity(basket, key, 2.5).lines[0]!.quantity).toBe(2.5);
    // A blank box or a fraction the system cannot store leaves the line as it was.
    expect(setLineQuantity(basket, key, Number.NaN).lines[0]!.quantity).toBe(1);
  });

  it('reports the invoice summary with a decimal quantity count', () => {
    const basket = addLine(invoice(), {
      productVariantId: 'variant-meat',
      productId: 'product-meat',
      name: 'لحمة بلدي',
      unitPricePiasters: 333,
      quantity: 1.25,
    });
    expect(summarize(basket).quantityCount).toBe(1.25);
    expect(summarize(basket).totalPiasters).toBe(416);
  });
});
