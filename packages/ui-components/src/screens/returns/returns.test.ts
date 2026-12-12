import { describe, expect, it } from 'vitest';
import { returnableQuantity } from './ReturnsScreen';
import salesReducer, {
  approveReturn,
  fetchPendingReturns,
  processReturn,
  rejectReturn,
  type OrderReturn,
} from '../../store/salesSlice';

/**
 * What can still come back, and what happens to the queue after a decision.
 *
 * Both are money questions. Returning more than was sold credits a shop for goods
 * it never had, and a decided return that stays in the queue is a refund somebody
 * approves twice.
 */
function makeReturn(overrides: Partial<OrderReturn> = {}): OrderReturn {
  return {
    id: 'return-1',
    originalOrderId: 'order-1',
    returnedByUserId: 'cashier-1',
    approvedByUserId: null,
    reason: 'العميل غيّر رأيه',
    refundMethod: 'cash',
    status: 'pending_approval',
    refundAmountPiasters: 4500,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    lines: [
      {
        id: 'line-1',
        originalOrderLineId: 'order-line-1',
        productVariantId: 'variant-1',
        productName: 'شاي',
        batchId: null,
        quantity: 1,
        refundAmountPiasters: 4500,
      },
    ],
    ...overrides,
  };
}

describe('how much of a line can still come back', () => {
  it('is the whole line when nothing was returned', () => {
    expect(returnableQuantity(3, [], 'order-line-1')).toBe(3);
  });

  it('takes off what is waiting for approval, so the same unit is not returned twice', () => {
    expect(returnableQuantity(3, [makeReturn()], 'order-line-1')).toBe(2);
  });

  it('takes off what was already approved', () => {
    expect(returnableQuantity(3, [makeReturn({ status: 'approved' })], 'order-line-1')).toBe(2);
  });

  it('releases a refused return back to the line', () => {
    expect(returnableQuantity(3, [makeReturn({ status: 'rejected' })], 'order-line-1')).toBe(3);
  });

  it('never goes below zero, however many returns a line collected', () => {
    expect(returnableQuantity(1, [makeReturn(), makeReturn({ id: 'return-2' })], 'order-line-1')).toBe(0);
  });

  it('ignores returns against other lines', () => {
    const other = makeReturn({
      lines: [
        {
          id: 'line-9',
          originalOrderLineId: 'order-line-9',
          productVariantId: 'variant-9',
          batchId: null,
          quantity: 5,
          refundAmountPiasters: 100,
        },
      ],
    });
    expect(returnableQuantity(3, [other], 'order-line-1')).toBe(3);
  });
});

describe('the approval queue', () => {
  const initial = salesReducer(undefined, { type: '@@INIT' });

  it('holds a return that needs approval', () => {
    const returned = makeReturn();
    const state = salesReducer(
      initial,
      processReturn.fulfilled({ returned, autoApproved: false }, 'req-1', {
        orderId: 'order-1',
        reason: 'العميل غيّر رأيه',
        lines: [{ orderLineId: 'order-line-1', returnQuantity: 1 }],
      }),
    );

    expect(state.pendingReturns.map((r) => r.id)).toEqual(['return-1']);
    expect(state.lastReturn?.id).toBe('return-1');
  });

  it('does not queue a return the server approved on its own', () => {
    const returned = makeReturn({ status: 'approved', approvedByUserId: 'manager-1' });
    const state = salesReducer(
      initial,
      processReturn.fulfilled({ returned, autoApproved: true }, 'req-1', {
        orderId: 'order-1',
        reason: 'العميل غيّر رأيه',
        lines: [{ orderLineId: 'order-line-1', returnQuantity: 1 }],
      }),
    );

    expect(state.pendingReturns).toEqual([]);
  });

  it('drops a return from the queue once it is approved', () => {
    const queued = salesReducer(initial, fetchPendingReturns.fulfilled([makeReturn()], 'req-2', undefined));
    const decided = salesReducer(
      queued,
      approveReturn.fulfilled(makeReturn({ status: 'approved' }), 'req-3', {
        orderId: 'order-1',
        returnId: 'return-1',
      }),
    );

    expect(decided.pendingReturns).toEqual([]);
    expect(decided.lastReturn?.status).toBe('approved');
  });

  it('drops a refused return from the queue too, and keeps it out of the print path', () => {
    const queued = salesReducer(initial, fetchPendingReturns.fulfilled([makeReturn()], 'req-2', undefined));
    const decided = salesReducer(
      queued,
      rejectReturn.fulfilled(makeReturn({ status: 'rejected' }), 'req-3', {
        orderId: 'order-1',
        returnId: 'return-1',
        reason: 'المنتج مستخدم',
      }),
    );

    expect(decided.pendingReturns).toEqual([]);
    expect(decided.lastReturn?.status).toBe('rejected');
  });
});
