import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { authHeaders } from '../../../../../../test-support/auth-token';
import { PATCH } from './route';
import { skipWithoutDatabase } from '../../../../../../test-support/database-gate';
import { ensureTenantFixture } from '../../../../../../test-support/tenant-fixture';

describe('PATCH /api/v1/products/:id/archive', () => {
  it('archives the product', async (ctx) => {
    await skipWithoutDatabase(ctx);
    await ensureTenantFixture();
    const request = new NextRequest('http://localhost/api/v1/products/product-1/archive', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        ...authHeaders(['catalog.delete']),
      },
      body: JSON.stringify({}),
    });

    const response = await PATCH(request, {
      params: Promise.resolve({ id: 'product-archive-1' }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.isDeleted).toBe(true);
  });
});
