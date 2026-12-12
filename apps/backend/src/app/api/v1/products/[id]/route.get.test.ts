import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { authHeaders } from '../../../../../test-support/auth-token';
import { GET } from './route';
import { skipWithoutDatabase } from '../../../../../test-support/database-gate';
import { ensureTenantFixture } from '../../../../../test-support/tenant-fixture';

describe('GET /api/v1/products/:id', () => {
  it('returns the full product detail', async (ctx) => {
    await skipWithoutDatabase(ctx);
    await ensureTenantFixture();
    const request = new NextRequest('http://localhost/api/v1/products/product-1', {
      headers: {
        ...authHeaders(['catalog.view']),
      },
    });

    const response = await GET(request, {
      params: Promise.resolve({ id: 'product-1' }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('product-1');
    expect(body.data.name).toBe('Coffee Beans');
  });
});
