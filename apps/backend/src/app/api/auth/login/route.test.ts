import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';
import { skipWithoutDatabase } from '../../../../test-support/database-gate';
import { ensureTenantFixture, FIXTURE_LOGIN } from '../../../../test-support/tenant-fixture';

describe('POST /api/auth/login', () => {
  it('returns an access token and user payload for valid credentials', async (ctx) => {
    await skipWithoutDatabase(ctx);
    await ensureTenantFixture();
    const request = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-request-id': 'req-1',
        // The tenant comes from the link, not the body; a licensed install sends
        // its slug here.
        'x-tenant-slug': FIXTURE_LOGIN.slug,
      },
      body: JSON.stringify({
        email: FIXTURE_LOGIN.email,
        password: FIXTURE_LOGIN.password,
        companyId: FIXTURE_LOGIN.companyId,
        deviceFingerprint: 'desktop-1',
        deviceType: 'desktop',
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.accessToken).toBeTruthy();
    expect(body.data.accessToken.split('.')).toHaveLength(3);
    expect(body.data.user.email).toBe(FIXTURE_LOGIN.email);
  });
});
