/**
 * Phase 20 — Security audit: JWT signing-key and realm separation.
 *
 * Rule under test (docs/Security.md §11.1):
 *   "Platform Admin login ... issues a structurally distinct JWT (different
 *    signing key, `aud: "platform-admin"` claim) from tenant tokens, and is never
 *    accepted by any `/v1/*` tenant endpoint — enforced by the token verification
 *    middleware checking `aud` before anything else."
 *
 * So two things must hold independently of the other:
 *   1. the two realms do not share a signing key, and
 *   2. each realm's token gate rejects the other realm's token.
 *
 * These are unit tests over the backend auth surface: `lib/token.ts` (issuers),
 * `lib/auth.ts` (tenant gate) and `lib/rbac.ts` (platform-admin gate).
 */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';

const TENANT_SIGNING_KEY = 'tenant-signing-key-that-is-32-chars!!';
const ADMIN_SIGNING_KEY = 'platform-admin-signing-key-32-chars!!';

// `token.ts` captures the signing key in a module-level const, so the
// environment has to be in place before the module is loaded.
process.env.JWT_SECRET = TENANT_SIGNING_KEY;
process.env.PLATFORM_ADMIN_JWT_SECRET = ADMIN_SIGNING_KEY;

const { JwtTokenIssuer, PlatformAdminTokenIssuer } = await import('./token');
const { getAuthContext } = await import('./auth');
const { requirePlatformAdmin } = await import('./rbac');

const TENANT_PAYLOAD = {
  userId: 'user-1',
  companyId: 'company-1',
  tenantSlug: 'test-tenant',
  branchRoles: ['sales.create'],
};

function base64Url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A syntactically valid JWT whose signature was not produced by any real key. */
function forgedToken(payload: object): string {
  return `${base64Url({ alg: 'HS256', typ: 'JWT' })}.${base64Url(payload)}.forged-signature`;
}

function requestWith(token?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  return new NextRequest('http://localhost/api/v1/products', { headers });
}

describe('JWT signing keys are separate per realm', () => {
  it('a platform-admin token is not signed with the tenant signing key', () => {
    const adminToken = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-1' });

    // The tenant key must not be able to mint (or validate) an admin token.
    expect(() => jwt.verify(adminToken, TENANT_SIGNING_KEY)).toThrow();
    expect(() => jwt.verify(adminToken, ADMIN_SIGNING_KEY)).not.toThrow();
  });

  it('a tenant token is not signed with the platform-admin signing key', () => {
    const tenantToken = new JwtTokenIssuer().issueAccessToken(TENANT_PAYLOAD);

    expect(() => jwt.verify(tenantToken, ADMIN_SIGNING_KEY)).toThrow();
  });
});

describe('tenant token gate (lib/auth.ts getAuthContext)', () => {
  it('rejects a token whose signature is not valid', () => {
    const forged = forgedToken(TENANT_PAYLOAD);

    expect(() => getAuthContext(requestWith(forged))).toThrow();
  });

  it('rejects an expired token', () => {
    const expired = jwt.sign(
      { ...TENANT_PAYLOAD, exp: Math.floor(Date.now() / 1000) - 60 },
      TENANT_SIGNING_KEY,
    );

    expect(() => getAuthContext(requestWith(expired))).toThrow();
  });

  it('rejects a platform-admin token', () => {
    const adminToken = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-1' });

    expect(() => getAuthContext(requestWith(adminToken))).toThrow();
  });

  it('accepts a tenant token issued for this realm', () => {
    const tenantToken = new JwtTokenIssuer().issueAccessToken(TENANT_PAYLOAD);

    expect(getAuthContext(requestWith(tenantToken))).toMatchObject(TENANT_PAYLOAD);
  });
});

describe('platform-admin token gate (lib/rbac.ts requirePlatformAdmin)', () => {
  /** The API error code a rejection carries, so the realm is identifiable. */
  async function rejectionCode(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      return (error as { code?: string }).code ?? 'NO_CODE';
    }
    throw new Error('expected the gate to reject, but it resolved');
  }

  it('rejects a tenant token with a realm-specific code, not a generic 401', async () => {
    const tenantToken = new JwtTokenIssuer().issueAccessToken(TENANT_PAYLOAD);

    await expect(requirePlatformAdmin(requestWith(tenantToken))).rejects.toThrow();
    expect(await rejectionCode(requirePlatformAdmin(requestWith(tenantToken)))).toBe(
      'TENANT_TOKEN_ON_PLATFORM_ROUTE',
    );
  });

  it('rejects a token claiming aud "platform-admin" that was signed with the tenant key', async () => {
    const forgedAdminToken = jwt.sign(
      { adminId: 'attacker', aud: 'platform-admin' },
      TENANT_SIGNING_KEY,
    );

    expect(await rejectionCode(requirePlatformAdmin(requestWith(forgedAdminToken)))).toBe(
      'PLATFORM_ADMIN_TOKEN_INVALID',
    );
  });

  it('rejects a request with no bearer token', async () => {
    expect(await rejectionCode(requirePlatformAdmin(requestWith()))).toBe(
      'PLATFORM_ADMIN_TOKEN_MISSING',
    );
  });

  it('accepts a platform-admin token issued for this realm and names the acting admin', async () => {
    const adminToken = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-1' });

    await expect(requirePlatformAdmin(requestWith(adminToken))).resolves.toEqual({
      adminId: 'admin-1',
    });
  });
});
