/**
 * /api/v1/warehouses — the warehouse belongs to a company, and it is returned
 * as the shape the shells read.
 *
 * Two defects are pinned here:
 *   1. PATCH loaded the warehouse by id alone, so a user of one tenant holding
 *      `inventory.batch.manage` could rename another tenant's warehouse. A
 *      warehouse of another company now answers 404 and is never saved.
 *   2. Both routes handed the `Warehouse` entity straight to `NextResponse.json`.
 *      Its state lives in private fields behind getters, so the payload carried
 *      `_name` and no `name`; the transfer wizard renders `w.name`, which left
 *      both warehouse dropdowns blank.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Warehouse } from '@packages/domain-inventory';

const state = vi.hoisted(() => ({
  warehouse: null as unknown,
  list: [] as unknown[],
  saved: [] as unknown[],
}));

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoWarehouseRepository: class {
    public async findById() {
      return state.warehouse;
    }
    public async findByCompany() {
      return state.list;
    }
    public async save(warehouse: unknown) {
      state.saved.push(warehouse);
    }
  },
}));

import { PATCH } from './route';
import { GET, POST } from '../route';
import { tenantToken } from '../../../../../test-support/auth-token';

function warehouseOf(companyId: string): Warehouse {
  return Warehouse.reconstitute({
    id: 'warehouse-1',
    companyId,
    name: 'المخزن الرئيسي',
    address: null,
    isDefault: true,
    isActive: true,
    managerId: null,
    isDeleted: false,
  });
}

function headers(permissions: string[], companyId = 'company-1'): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${tenantToken(permissions, { companyId })}`,
  };
}

function patchRequest(body: unknown, companyId = 'company-1'): NextRequest {
  return new NextRequest('http://localhost/api/v1/warehouses/warehouse-1', {
    method: 'PATCH',
    headers: headers(['inventory.batch.manage'], companyId),
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: 'warehouse-1' }) };

describe('PATCH /api/v1/warehouses/:id', () => {
  beforeEach(() => {
    state.saved = [];
  });

  it("refuses another company's warehouse with 404 and never saves it", async () => {
    state.warehouse = warehouseOf('company-2');

    const response = await PATCH(patchRequest({ name: 'اسم من محل تاني' }), params);
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(state.saved).toHaveLength(0);
  });

  it('renames the caller’s own warehouse and answers with the readable shape', async () => {
    state.warehouse = warehouseOf('company-1');

    const response = await PATCH(patchRequest({ name: 'المخزن الفرعي' }), params);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.name).toBe('المخزن الفرعي');
    expect(body.data).not.toHaveProperty('_name');
    expect(state.saved).toHaveLength(1);
  });

  it('still answers 404 for a warehouse that does not exist', async () => {
    state.warehouse = null;

    const response = await PATCH(patchRequest({ name: 'x' }), params);

    expect(response.status).toBe(404);
    expect(state.saved).toHaveLength(0);
  });
});

describe('GET /api/v1/warehouses', () => {
  it('lists the company’s warehouses with a name the shells can render', async () => {
    state.list = [warehouseOf('company-1')];

    const response = await GET(
      new NextRequest('http://localhost/api/v1/warehouses', {
        headers: headers(['inventory.view']),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].name).toBe('المخزن الرئيسي');
    expect(body.data[0]).not.toHaveProperty('_name');
  });
});

describe('POST /api/v1/warehouses', () => {
  it('answers with the created warehouse in the same readable shape', async () => {
    const response = await POST(
      new NextRequest('http://localhost/api/v1/warehouses', {
        method: 'POST',
        headers: headers(['inventory.batch.manage']),
        body: JSON.stringify({ name: 'مخزن جديد', isDefault: false }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.name).toBe('مخزن جديد');
    expect(body.data.companyId).toBe('company-1');
    expect(body.data).not.toHaveProperty('_name');
  });
});
