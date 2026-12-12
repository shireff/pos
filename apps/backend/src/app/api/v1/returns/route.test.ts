/**
 * The queue an approver can actually see.
 *
 * Approval needs sales.refund.approve, and without a listing the approver could
 * only reach a return by already knowing its order: the person who had to decide
 * the refund was the one person who could not find it. These post and read past
 * the screens, the way a client that ignores the UI would.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const findPendingApproval = vi.fn();

vi.mock('../sales/sales.deps', () => ({
  getSalesRepos: () => ({ returnRepo: { findPendingApproval } }),
}));

import { GET } from './route';
import { authHeaders } from '../../../../test-support/auth-token';

function get(permissions: string[]): NextRequest {
  return new NextRequest('http://localhost/api/v1/returns', {
    method: 'GET',
    headers: authHeaders(permissions),
  });
}

const pendingReturn = {
  id: 'return-1',
  originalOrderId: 'order-1',
  returnedByUserId: 'cashier-1',
  approvedByUserId: null,
  reason: 'العميل رجع المنتج',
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
};

describe('the pending returns queue', () => {
  beforeEach(() => {
    findPendingApproval.mockReset();
    findPendingApproval.mockResolvedValue([pendingReturn]);
  });

  it('is refused to a cashier who may take a return but not approve one', async () => {
    const response = await GET(get(['sales.return.create', 'sales.view']));

    expect(response.status).toBe(403);
    expect(await response.text()).toContain('sales.refund.approve');
    expect(findPendingApproval).not.toHaveBeenCalled();
  });

  it('is refused to an unauthenticated caller', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/v1/returns', { method: 'GET' }),
    );

    expect(response.status).toBe(401);
    expect(findPendingApproval).not.toHaveBeenCalled();
  });

  it('lists what is pending for the caller\'s own company', async () => {
    const response = await GET(get(['sales.refund.approve']));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0].id).toBe('return-1');
    expect(body.data[0].status).toBe('pending_approval');
    // The company comes from the verified token, never from the caller.
    expect(findPendingApproval).toHaveBeenCalledWith(expect.any(String));
    expect(findPendingApproval.mock.calls[0][0]).not.toBe('');
  });

  it('carries the line name, because the receipt the approver prints needs it', async () => {
    const response = await GET(get(['sales.refund.approve']));

    const body = (await response.json()) as { data: Array<{ lines: Array<Record<string, unknown>> }> };
    expect(body.data[0].lines[0].productName).toBe('شاي');
  });
});
