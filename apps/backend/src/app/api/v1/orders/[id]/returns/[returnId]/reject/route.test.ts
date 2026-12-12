/**
 * Phase 20 — a pending return can be rejected, and rejecting it moves nothing
 * (docs/Security.md §5 "refunds/returns"; §6.4 requires the decision be recorded).
 *
 * The invariant this file exists for: rejection must not restore stock and must
 * not reverse loyalty points. Approve does both because approving is the moment
 * the goods come back; a rejected return never had stock or points move, so
 * reversing them here would credit the shop with stock it never received.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Return } from '@packages/domain-sales';

const state = vi.hoisted(() => ({
  recorded: [] as Record<string, unknown>[],
  saved: [] as Return[],
  order: null as Record<string, unknown> | null,
  returnEntity: null as Return | null,
  stockMoves: 0,
  loyaltyCalls: 0,
}));

vi.mock('../../../../../../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
  recordAuditEntryFor: async (_identity: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
}));

vi.mock('../../../../../sales/sales.deps', () => ({
  getSalesRepos: () => ({
    orderRepo: {
      findById: async () => state.order,
      save: async () => undefined,
    },
    returnRepo: {
      findById: async () => state.returnEntity,
      save: async (entity: Return) => {
        state.saved.push(entity);
      },
    },
    stockMovementRepo: {
      save: async () => {
        state.stockMoves += 1;
      },
    },
    stockItemRepo: {
      save: async () => {
        state.stockMoves += 1;
      },
    },
    loyaltyPort: {
      reverseOnReturn: async () => {
        state.loyaltyCalls += 1;
      },
    },
  }),
}));

import { POST } from './route';
import { authHeaders } from '../../../../../../../../test-support/auth-token';

function pendingReturn(overrides: Record<string, unknown> = {}): Return {
  return Return.reconstitute({
    id: 'return-1',
    originalOrderId: 'order-1',
    returnedByUserId: 'user-1',
    approvedByUserId: null,
    reason: 'damaged',
    refundMethod: 'cash',
    status: 'pending_approval',
    refundAmountPiasters: 5000,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lines: [],
    ...overrides,
  } as never);
}

function rejectRequest(permissions: string[] = ['sales.refund.approve']): NextRequest {
  return new NextRequest('http://localhost/api/v1/orders/order-1/returns/return-1/reject', {
    method: 'POST',
    headers: authHeaders(permissions),
  });
}

const params = Promise.resolve({ id: 'order-1', returnId: 'return-1' });

describe('POST /api/v1/orders/:id/returns/:returnId/reject', () => {
  beforeEach(() => {
    state.recorded.length = 0;
    state.saved.length = 0;
    state.stockMoves = 0;
    state.loyaltyCalls = 0;
    state.order = { id: 'order-1', companyId: 'company-1', lines: [] };
    state.returnEntity = pendingReturn();
  });

  it('rejects the return, records return.rejected, and moves no stock or points', async () => {
    const response = await POST(rejectRequest(), { params });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.status).toBe('rejected');

    expect(state.saved).toHaveLength(1);
    expect(state.saved[0].status).toBe('rejected');

    // The point of the route: a rejection is not a reversed sale.
    expect(state.stockMoves).toBe(0);
    expect(state.loyaltyCalls).toBe(0);

    const entry = state.recorded.find((r) => r.actionCode === 'return.rejected');
    expect(entry).toBeDefined();
    expect(entry?.entityType).toBe('sales_return');
    expect(entry?.entityId).toBe('return-1');
    expect(entry?.before).toMatchObject({ status: 'pending_approval', orderId: 'order-1' });
    expect(entry?.after).toMatchObject({ status: 'rejected' });
  });

  it('keeps the reason the manager gave in the audit trail', async () => {
    const request = new NextRequest('http://localhost/api/v1/orders/order-1/returns/return-1/reject', {
      method: 'POST',
      headers: authHeaders(['sales.refund.approve']),
      body: JSON.stringify({ reason: 'customer changed their mind' }),
    });

    const response = await POST(request, { params });

    expect(response.status).toBe(200);
    const entry = state.recorded.find((r) => r.actionCode === 'return.rejected');
    expect(entry?.after).toMatchObject({ reason: 'customer changed their mind' });
  });

  it('refuses a caller without sales.refund.approve', async () => {
    const response = await POST(rejectRequest(['sales.view']), { params });

    expect(response.status).toBe(403);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });

  it("answers 404 for another company's order and rejects nothing", async () => {
    state.order = null;

    const response = await POST(rejectRequest(), { params });

    expect(response.status).toBe(404);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });

  it('answers 404 when the return belongs to a different order', async () => {
    state.returnEntity = pendingReturn({ originalOrderId: 'order-999' });

    const response = await POST(rejectRequest(), { params });

    expect(response.status).toBe(404);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });

  it('answers 400 for a return that is not pending approval', async () => {
    state.returnEntity = pendingReturn({ status: 'approved' });

    const response = await POST(rejectRequest(), { params });

    expect(response.status).toBe(400);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });
});
