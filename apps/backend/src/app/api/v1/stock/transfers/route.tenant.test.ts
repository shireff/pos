/**
 * /api/v1/stock/transfers — the list is the caller's company, the requester is
 * the caller.
 *
 * `findByWarehouse` filters by warehouse only, so passing another tenant's
 * warehouse id returned that tenant's transfers. The create path also signed the
 * transfer with the body's `requestedByUserId`, falling back to a hardcoded
 * 'user-1'.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ executed: [] as Record<string, unknown>[], list: [] as unknown[] }));

vi.mock('@packages/application-inventory', () => ({
  TransferStockCommand: class {
    public async execute(input: Record<string, unknown>) {
      state.executed.push(input);
      return { id: 'transfer-1', status: 'draft' };
    }
  },
}));

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoStockTransferRepository: class {
    public async findByWarehouse() {
      return state.list;
    }
  },
  MongoWarehouseRepository: class {},
  MongoStockMovementEventRepository: class {},
  MongoStockItemRepository: class {},
}));

import { GET, POST } from './route';
import { tenantToken } from '../../../../../test-support/auth-token';

function headers(permissions: string[], companyId = 'company-1'): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${tenantToken(permissions, { companyId, userId: 'user-7' })}`,
  };
}

describe('GET /api/v1/stock/transfers', () => {
  beforeEach(() => {
    state.list = [
      { id: 'transfer-own', companyId: 'company-1' },
      { id: 'transfer-other', companyId: 'company-2' },
    ];
  });

  it("never returns another company's transfers", async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/v1/stock/transfers?warehouseId=warehouse-9', {
        headers: headers(['inventory.view']),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.map((t: { id: string }) => t.id)).toEqual(['transfer-own']);
  });
});

describe('POST /api/v1/stock/transfers', () => {
  beforeEach(() => {
    state.executed = [];
  });

  it('signs the transfer with the caller, not with the body or a hardcoded user', async () => {
    const response = await POST(
      new NextRequest('http://localhost/api/v1/stock/transfers', {
        method: 'POST',
        headers: headers(['inventory.transfer.create']),
        body: JSON.stringify({
          fromWarehouseId: 'warehouse-1',
          toWarehouseId: 'warehouse-2',
          requestedByUserId: 'someone-else',
          lines: [{ productId: 'product-1', quantity: 2 }],
        }),
      }),
    );

    expect(response.status).toBe(201);
    expect(state.executed[0].requestedByUserId).toBe('user-7');
    expect(state.executed[0].companyId).toBe('company-1');
  });
});
