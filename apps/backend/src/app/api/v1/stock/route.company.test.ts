/**
 * POST /api/v1/stock — the adjustment belongs to the caller's company.
 *
 * The route validated a `companyId` in the body and handed it to the command, so
 * a user of one tenant holding `inventory.adjust` could move another tenant's
 * stock by naming that tenant. The company is now the verified token's, and a
 * body value is ignored. The same path is served at /stock/adjustments, which
 * re-exports this handler, so both are covered.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ executed: [] as Record<string, unknown>[] }));

vi.mock('@packages/application-inventory', () => ({
  AdjustStockCommand: class {
    public async execute(input: Record<string, unknown>) {
      state.executed.push(input);
      return { applied: true };
    }
  },
  GetStockLevelsQuery: class {},
  GetStockMovementsQuery: class {},
}));

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoStockMovementEventRepository: class {},
  MongoStockItemRepository: class {},
  MongoBatchRepository: class {},
  MongoWarehouseRepository: class {},
}));

vi.mock('../../../../lib/audit-log', () => ({
  recordAuditEntry: async () => undefined,
}));

import { POST } from './route';
import { tenantToken } from '../../../../test-support/auth-token';

function request(body: Record<string, unknown>, companyId = 'company-1'): NextRequest {
  return new NextRequest('http://localhost/api/v1/stock', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${tenantToken(['inventory.adjust'], { companyId })}`,
    },
    body: JSON.stringify(body),
  });
}

const validBody = {
  warehouseId: 'warehouse-1',
  productId: 'product-1',
  quantity: -3,
  reason: 'تالف أثناء الترتيب',
};

describe('POST /api/v1/stock', () => {
  beforeEach(() => {
    state.executed = [];
  });

  it("adjusts the caller's own company even when the body names another", async () => {
    const response = await POST(request({ ...validBody, companyId: 'company-2' }));

    expect(response.status).toBe(200);
    expect(state.executed).toHaveLength(1);
    expect(state.executed[0].companyId).toBe('company-1');
  });

  it('still adjusts when the body omits the company', async () => {
    const response = await POST(request(validBody));

    expect(response.status).toBe(200);
    expect(state.executed[0].companyId).toBe('company-1');
  });

  it('refuses an adjustment with no reason', async () => {
    const response = await POST(request({ ...validBody, reason: '' }));

    expect(response.status).toBe(400);
    expect(state.executed).toHaveLength(0);
  });
});
