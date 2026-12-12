import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { authHeaders } from '../../../../test-support/auth-token';
import { POST } from './route';

/**
 * A product is created in the company the session was minted for, and nowhere
 * else.
 *
 * The route used to read `companyId` from the body and fall back to the token,
 * which let a caller holding a valid session for one shop create a product in
 * another by sending its id. The field is now refused rather than overridden, so
 * a client that sends the wrong company hears about it instead of writing into a
 * shop it cannot see.
 */
describe('POST /api/v1/products tenant isolation', () => {
  const request = (body: Record<string, unknown>): NextRequest =>
    new NextRequest('http://localhost/api/v1/products', {
      method: 'POST',
      headers: authHeaders(['catalog.create']),
      body: JSON.stringify(body),
    });

  it('refuses a body companyId that names another tenant', async () => {
    // The token is minted for company-1; the body asks for company-2.
    const response = await POST(request({ companyId: 'company-2', name: 'Coffee Beans' }));

    expect(response.status).toBe(403);
    const payload = await response.json();
    expect(payload.success).toBe(false);
    expect(payload.error.code).toBe('TENANT_MISMATCH_IN_BODY');
  });

})
