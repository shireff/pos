import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';
import { skipWithoutDatabase } from '../../../../../../test-support/database-gate';
import { ensureTenantFixture } from '../../../../../../test-support/tenant-fixture';
import { authHeaders } from '../../../../../../test-support/auth-token';

describe('GET /api/v1/products/:id/stock', () => {
  it('returns stock levels by warehouse', async (ctx) => {
    await skipWithoutDatabase(ctx);
    await ensureTenantFixture();
    // The company comes from the token, so the call needs a session: without
    // one the route answers 401, which is the correct answer and was the reason
    // this test could not pass before.
    const request = new NextRequest('http://localhost/api/v1/products/product-1/stock', {
      headers: { ...authHeaders(['inventory.view']) },
    });

    const response = await GET(request, {
      params: Promise.resolve({ id: 'product-1' }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.items.length).toBeGreaterThan(0);
    expect(body.data.items[0].warehouseId).toBe('main');
  });
});
