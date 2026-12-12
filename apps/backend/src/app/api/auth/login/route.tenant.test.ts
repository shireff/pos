/**
 * The sign-in request cannot choose its own tenant.
 *
 * The tenant comes from the link the request arrived on. A body that names a
 * different company or slug is refused rather than obeyed: this is the same
 * body-trust rule that was applied to companyId across the rest of the API, and
 * here it is the difference between "the password is shared" and "the clients can
 * reach each other".
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('../../../../lib/tenant', async () => {
  const actual = await vi.importActual<typeof import('../../../../lib/tenant')>(
    '../../../../lib/tenant',
  );
  return {
    ...actual,
    requireTenant: async () => ({
      slug: 'abu-tarek',
      companyId: 'company-a',
      name: 'Abu Tarek Market',
      link: 'https://abu-tarek.example.com',
    }),
  };
});

// No database in this test: the tenant gate runs before any query, so reaching
// the repository is itself the evidence that the gate let the request through.
vi.mock('../../../../lib/cloud-db', () => ({
  getMongoDb: async () => {
    throw new Error('no database in this test');
  },
}));

const { POST } = await import('./route');

function loginRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://abu-tarek.localhost:3001/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: 'abu-tarek.localhost:3001' },
    body: JSON.stringify({
      email: 'owner@example.com',
      password: 'the-shared-password',
      deviceFingerprint: 'desktop-client',
      deviceType: 'desktop',
      ...body,
    }),
  });
}

describe('POST /api/auth/login — the tenant comes from the link', () => {
  it("refuses a body companyId from another client's tenant", async () => {
    const response = await POST(loginRequest({ companyId: 'company-b' }));
    const body = (await response.json()) as { error?: { code?: string } };

    expect(response.status).toBe(403);
    expect(body.error?.code).toBe('TENANT_MISMATCH');
  });

  it('refuses a body tenantSlug that is not the link', async () => {
    const response = await POST(loginRequest({ tenantSlug: 'other-client' }));
    const body = (await response.json()) as { error?: { code?: string } };

    expect(response.status).toBe(403);
    expect(body.error?.code).toBe('TENANT_MISMATCH');
  });

  it('accepts a body that agrees with the link', async () => {
    const response = await POST(loginRequest({ tenantSlug: 'abu-tarek', companyId: 'company-a' }));
    const body = (await response.json()) as { error?: { code?: string } };

    // It got past the tenant gate and failed later, on the database this test
    // does not have — which is what "the gate let it through" means here.
    expect(body.error?.code).not.toBe('TENANT_MISMATCH');
    expect(response.status).not.toBe(403);
  });
});
