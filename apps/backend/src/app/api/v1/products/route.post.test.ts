import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { authHeaders } from '../../../../test-support/auth-token';
import { POST } from './route';
import { skipWithoutDatabase } from '../../../../test-support/database-gate';
import { ensureTenantFixture } from '../../../../test-support/tenant-fixture';

describe('POST /api/v1/products', () => {
  it('creates a product from the request body', async (ctx) => {
    await skipWithoutDatabase(ctx);
    await ensureTenantFixture();
    const request = new NextRequest('http://localhost/api/v1/products', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...authHeaders(['catalog.create']),
      },
      body: JSON.stringify({
        companyId: 'company-1',
        // The route reads the localized pair the catalog screen collects and
        // keeps the Arabic name, which is the shop's own. A bare string here made
        // the product's name undefined.
        name: { ar: 'بن', en: 'Coffee Beans' },
        description: 'fresh beans',
        sku: 'COF-NEW',
        sellingPrice: 2500,
        costPrice: 1800,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.name).toBe('بن');
    expect(body.data.variants[0].sku).toBe('COF-NEW');
  });
});
