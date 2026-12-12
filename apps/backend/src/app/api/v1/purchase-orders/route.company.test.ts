/**
 * POST /api/v1/purchase-orders — the order belongs to the caller's company and
 * the requester is the token's user.
 *
 * The route passed the body's `companyId` and `requestedByUserId` to the command,
 * so a user of one tenant holding `purchasing.po.create` could open a purchase order
 * in another tenant and sign it with somebody else's user id.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ executed: [] as Record<string, unknown>[] }));

vi.mock('@packages/application-purchasing', () => ({
  CreatePurchaseOrderCommand: class {
    public async execute(input: Record<string, unknown>) {
      state.executed.push(input);
      return { id: 'po-1', companyId: input.companyId, status: 'draft', lines: [] };
    }
  },
  SubmitForApprovalCommand: class {
    public async execute() {
      return { id: 'po-1', status: 'pending_approval' };
    }
  },
}));

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoPurchaseOrderRepository: class {},
}));

vi.mock('../../../../lib/audit-log', () => ({ recordAuditEntry: async () => undefined }));

import { POST } from './route';
import { tenantToken } from '../../../../test-support/auth-token';

const body = {
  companyId: 'company-2',
  requestedByUserId: 'someone-else',
  branchId: 'branch-1',
  supplierId: 'supplier-1',
  expectedDeliveryDate: '2026-12-20',
  lines: [{ productId: 'product-1', unitId: 'unit-1', orderedQuantity: 5, unitPricePiasters: 1000 }],
};

function request(): NextRequest {
  return new NextRequest('http://localhost/api/v1/purchase-orders', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${tenantToken(['purchasing.po.create'], { companyId: 'company-1', userId: 'user-7' })}`,
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/v1/purchase-orders', () => {
  beforeEach(() => {
    state.executed = [];
  });

  it("opens the order in the caller's company and signs it as the caller", async () => {
    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(state.executed).toHaveLength(1);
    expect(state.executed[0].companyId).toBe('company-1');
    expect(state.executed[0].requestedByUserId).toBe('user-7');
  });
});
