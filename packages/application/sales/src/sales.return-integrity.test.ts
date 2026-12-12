import { describe, it, expect, vi } from 'vitest';
import { Order, Return, ReturnLine } from '@packages/domain-sales';
import { ProcessReturnCommand } from './use-cases';
import { makeRepos } from './sales.test-support';

/**
 * A refund is the money the customer paid, for the units they bring back.
 *
 * Before this rule the refund amount came from the request body and nothing
 * checked it against the sale, and the same line could be returned again and
 * again. Both were a cashier helping himself out of the drawer.
 */
function orderWith(overrides: {
  quantity?: number;
  unitPricePiasters?: number;
  discountAmountPiasters?: number;
  taxAmountPiasters?: number;
  tenders?: Array<{ tenderType: 'cash' | 'card' | 'store_credit'; amountPiasters: number }>;
} = {}): Order {
  const quantity = overrides.quantity ?? 2;
  const unitPrice = overrides.unitPricePiasters ?? 5000;
  const discount = overrides.discountAmountPiasters ?? 0;
  const tax = overrides.taxAmountPiasters ?? 0;
  const total = unitPrice * quantity - discount + tax;
  return Order.complete({
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    customerId: 'cust-1',
    clientTxnId: 'txn-integrity',
    shiftSessionId: null,
    subtotalPiasters: unitPrice * quantity,
    discountTotalPiasters: discount,
    taxTotalPiasters: tax,
    grandTotalPiasters: total,
    lines: [
      {
        productVariantId: 'v1',
        batchId: null,
        quantity,
        unitPricePiasters: unitPrice,
        discountAmountPiasters: discount,
        taxAmountPiasters: tax,
        costSnapshotPiasters: 0,
      },
    ],
    payments: (overrides.tenders ?? [{ tenderType: 'cash', amountPiasters: total }]).map((p) => ({
      ...p,
      providerReference: null,
    })),
  });
}

function priorReturn(order: Order, quantity: number, status: 'approved' | 'pending_approval' | 'rejected'): Return {
  const ret = Return.create({
    companyId: order.companyId,
    originalOrderId: order.id,
    returnedByUserId: 'k1',
    reason: 'earlier return',
    refundMethod: 'cash',
    status,
    refundAmountPiasters: 0,
  });
  ret.addLine(
    ReturnLine.create({
      returnId: ret.id,
      originalOrderLineId: order.lines[0].id,
      productVariantId: 'v1',
      batchId: null,
      quantity,
      refundAmountPiasters: 0,
    }),
  );
  return ret;
}

function build(repos: ReturnType<typeof makeRepos>, thresholdPiasters = 0) {
  return new ProcessReturnCommand(
    repos.orderRepo,
    repos.returnRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.loyaltyPort,
    null,
    { getRefundApprovalThresholdPiasters: () => Promise.resolve(thresholdPiasters) },
  );
}

function input(order: Order, quantity: number, extra: Record<string, unknown> = {}) {
  return {
    companyId: 'c1',
    orderId: order.id,
    returnedByUserId: 'k1',
    reason: 'customer changed mind',
    warehouseId: 'w1',
    lines: [{ orderLineId: order.lines[0].id, returnQuantity: quantity }],
    ...extra,
  };
}

describe('return integrity — sales/return-integrity.test.ts', () => {
  it('refunds what the customer paid, not what the request asks for', async () => {
    const order = orderWith({ quantity: 2, unitPricePiasters: 5000 });
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity } = await build(repos).execute(input(order, 2));
    expect(returnEntity.refundAmountPiasters).toBe(10000);
  });

  it('includes the line discount and tax in the refund', async () => {
    const order = orderWith({
      quantity: 2,
      unitPricePiasters: 5000,
      discountAmountPiasters: 1000,
      taxAmountPiasters: 1260,
    });
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity } = await build(repos).execute(input(order, 2));
    expect(returnEntity.refundAmountPiasters).toBe(10260);
  });

  it('refunds a partial quantity proportionally', async () => {
    const order = orderWith({ quantity: 3, unitPricePiasters: 3333 });
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity } = await build(repos).execute(input(order, 1));
    expect(returnEntity.refundAmountPiasters).toBe(3333);
  });

  it('refuses to return more units than were sold', async () => {
    const order = orderWith({ quantity: 2 });
    const repos = makeRepos({ findOrderById: order });
    await expect(build(repos).execute(input(order, 3))).rejects.toThrow(/2 were sold/);
  });

  it('refuses to return a line that is already fully returned', async () => {
    const order = orderWith({ quantity: 2 });
    const repos = makeRepos({ findOrderById: order });
    repos.returnRepo.findByOrder = vi.fn().mockResolvedValue([priorReturn(order, 2, 'approved')]);
    await expect(build(repos).execute(input(order, 1))).rejects.toThrow(/0 remain/);
  });

  it('counts a return awaiting approval against what may still be returned', async () => {
    const order = orderWith({ quantity: 2 });
    const repos = makeRepos({ findOrderById: order });
    repos.returnRepo.findByOrder = vi.fn().mockResolvedValue([priorReturn(order, 2, 'pending_approval')]);
    await expect(build(repos).execute(input(order, 1))).rejects.toThrow(/0 remain/);
  });

  it('frees the quantity again when the earlier return was rejected', async () => {
    const order = orderWith({ quantity: 2 });
    const repos = makeRepos({ findOrderById: order });
    repos.returnRepo.findByOrder = vi.fn().mockResolvedValue([priorReturn(order, 2, 'rejected')]);
    const { returnEntity } = await build(repos).execute(input(order, 2));
    expect(returnEntity.refundAmountPiasters).toBe(10000);
  });

  it('refuses a line that is not on the sale', async () => {
    const order = orderWith();
    const repos = makeRepos({ findOrderById: order });
    await expect(
      build(repos).execute({
        ...input(order, 1),
        lines: [{ orderLineId: 'not-on-this-sale', returnQuantity: 1 }],
      }),
    ).rejects.toThrow(/has no line/);
  });

  it('refunds a card sale to the card, not out of the drawer', async () => {
    const order = orderWith({ tenders: [{ tenderType: 'card', amountPiasters: 10000 }] });
    const repos = makeRepos({ findOrderById: order });
    await expect(
      build(repos).execute(input(order, 1, { refundMethod: 'cash' })),
    ).rejects.toThrow(/was not used to pay/);
  });

  it('defaults the refund to the tender the sale was paid with', async () => {
    const order = orderWith({ tenders: [{ tenderType: 'card', amountPiasters: 10000 }] });
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity } = await build(repos).execute(input(order, 1));
    expect(returnEntity.refundMethod).toBe('card');
  });

  it('allows store credit whatever the sale was paid with', async () => {
    const order = orderWith({ tenders: [{ tenderType: 'card', amountPiasters: 10000 }] });
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity } = await build(repos).execute(input(order, 1, { refundMethod: 'store_credit' }));
    expect(returnEntity.refundMethod).toBe('store_credit');
  });

  it('takes the approval threshold from settings, not from the request', async () => {
    const order = orderWith({ quantity: 1, unitPricePiasters: 10000 });
    const repos = makeRepos({ findOrderById: order });
    const { autoApproved } = await build(repos, 0).execute(
      input(order, 1, { refundApprovalThresholdPiasters: 999999 }),
    );
    expect(autoApproved).toBe(false);
  });

  it('refuses to return a voided sale', async () => {
    const order = orderWith();
    order.void('wrong price', null);
    const repos = makeRepos({ findOrderById: order });
    await expect(build(repos).execute(input(order, 1))).rejects.toThrow(/only a completed sale/);
  });
});
