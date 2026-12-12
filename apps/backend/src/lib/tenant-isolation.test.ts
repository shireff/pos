/**
 * Tenant isolation by link.
 *
 * The rule under test: a token minted on one client's link is rejected on another
 * client's link, even when the credentials behind it are identical, and no request
 * can choose its own tenant from a body field. These are the tests the isolation
 * claim rests on, so they exercise the real token issuer and the real resolver
 * rather than a stand-in for either.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

process.env.JWT_SECRET = 'tenant-signing-key-that-is-32-chars!!';

const { JwtTokenIssuer, verifyTenantAccessToken } = await import('./token');
const { getAuthContext, getCompanyId } = await import('./auth');
const { resolveTenantSlug, TENANT_HEADER, assertTenantMatchesLink, tenantLink } = await import(
  './tenant'
);
const { assertTenantPermission } = await import('./tenant-permissions');
const { TenantMismatchError } = await import('./errors');

function tokenFor(slug: string, companyId: string, permissions: string[] = []): string {
  return new JwtTokenIssuer().issueAccessToken({
    userId: 'user-1',
    companyId,
    tenantSlug: slug,
    branchRoles: permissions,
  });
}

function request(url: string, token?: string, headers: Record<string, string> = {}): NextRequest {
  const all: Record<string, string> = { ...headers };
  if (token) all.authorization = `Bearer ${token}`;
  return new NextRequest(url, { headers: all });
}

describe('the link decides the tenant', () => {
  it('reads the tenant from the client subdomain', () => {
    const slug = resolveTenantSlug(request('http://abu-tarek.localhost:3001/api/v1/products'));
    expect(slug?.value).toBe('abu-tarek');
  });

  it('reads the tenant from the licensed slug a desktop install sends', () => {
    const slug = resolveTenantSlug(
      request('http://localhost:3001/api/v1/products', undefined, { [TENANT_HEADER]: 'abu-tarek' }),
    );
    expect(slug?.value).toBe('abu-tarek');
  });

  it('lets the link win over the header, so a caller cannot override its own link', () => {
    const slug = resolveTenantSlug(
      request('http://abu-tarek.localhost:3001/api/v1/products', undefined, {
        [TENANT_HEADER]: 'other-client',
      }),
    );
    expect(slug?.value).toBe('abu-tarek');
  });

  it('names no tenant on a bare host', () => {
    expect(resolveTenantSlug(request('http://localhost:3001/api/v1/products'))).toBeNull();
  });

  it('derives the link from the slug, with no second identifier to keep in step', () => {
    const before = process.env.TENANT_BASE_DOMAIN;
    process.env.TENANT_BASE_DOMAIN = 'retail.example.com';
    try {
      expect(tenantLink('abu-tarek')).toBe('https://abu-tarek.retail.example.com');
    } finally {
      if (before === undefined) delete process.env.TENANT_BASE_DOMAIN;
      else process.env.TENANT_BASE_DOMAIN = before;
    }
  });

  it('says there is no link yet when no domain is configured, rather than a placeholder', () => {
    // A made-up host handed to the master would be sent to a client as if it were
    // real. Null says "not yet", and the master shows that instead.
    const before = process.env.TENANT_BASE_DOMAIN;
    delete process.env.TENANT_BASE_DOMAIN;
    try {
      expect(tenantLink('abu-tarek')).toBeNull();
    } finally {
      if (before !== undefined) process.env.TENANT_BASE_DOMAIN = before;
    }
  });
});

describe('a token is bound to the link it was minted on', () => {
  const tenantAToken = tokenFor('abu-tarek', 'company-a');

  it('accepts the token on its own tenant link', () => {
    const ctx = getAuthContext(
      request('http://abu-tarek.localhost:3001/api/v1/products', tenantAToken),
    );
    expect(ctx.tenantSlug).toBe('abu-tarek');
    expect(ctx.companyId).toBe('company-a');
  });

  it("rejects the token on another tenant's link", () => {
    expect(() =>
      getAuthContext(request('http://other-client.localhost:3001/api/v1/products', tenantAToken)),
    ).toThrowError(TenantMismatchError);
  });

  it("rejects it on another tenant's link even when the credentials are identical", () => {
    // Same user, same email, same password: only the link differs. This is the
    // case a shared password would otherwise leak across clients.
    const sameCredentialsOnA = tokenFor('abu-tarek', 'company-a', ['sales.create']);
    const sameCredentialsOnB = tokenFor('other-client', 'company-a', ['sales.create']);
    expect(verifyTenantAccessToken(sameCredentialsOnA)).not.toBeNull();
    expect(verifyTenantAccessToken(sameCredentialsOnB)).not.toBeNull();

    expect(() =>
      getAuthContext(request('http://other-client.localhost:3001/api/v1/products', sameCredentialsOnA)),
    ).toThrow();
    expect(() =>
      getAuthContext(request('http://abu-tarek.localhost:3001/api/v1/products', sameCredentialsOnB)),
    ).toThrow();
  });

  it('rejects it on another tenant link sent through the licensed-slug header', () => {
    expect(() =>
      assertTenantMatchesLink(
        request('http://localhost:3001/api/v1/products', undefined, {
          [TENANT_HEADER]: 'other-client',
        }),
        'abu-tarek',
      ),
    ).toThrow();
  });

  it('accepts it where the request names no tenant at all', () => {
    // A bare API host cannot contradict the token; the token's own tenant stands.
    // The link is what adds a second opinion, and there is none here.
    expect(() =>
      getAuthContext(request('http://localhost:3001/api/v1/products', tenantAToken)),
    ).not.toThrow();
  });

  it('refuses a token that carries no tenant at all', () => {
    const legacy = new JwtTokenIssuer().issueAccessToken({
      userId: 'user-1',
      companyId: 'company-a',
      // A token minted before tenants existed: it cannot be checked against a link.
      tenantSlug: '',
      branchRoles: [],
    });
    expect(verifyTenantAccessToken(legacy)).toBeNull();
  });
});

describe('the company is scoped from the resolved tenant, never from a request body', () => {
  it('takes the company id from the token', () => {
    const token = tokenFor('abu-tarek', 'company-a');
    const companyId = getCompanyId(
      request('http://abu-tarek.localhost:3001/api/v1/products?companyId=company-b', token),
    );
    expect(companyId).toBe('company-a');
  });
});

describe('a tenant session can never hold a platform permission', () => {
  it('refuses a platform code even when the token lists it', async () => {
    const token = tokenFor('abu-tarek', 'company-a', [
      'platform.accounts.suspend',
      'sales.create',
    ]);
    const req = request('http://abu-tarek.localhost:3001/api/v1/products', token);
    await expect(assertTenantPermission(req, 'platform.accounts.suspend')).rejects.toThrow();
  });

  it('allows a tenant code the token lists', async () => {
    const token = tokenFor('abu-tarek', 'company-a', ['sales.create']);
    const req = request('http://abu-tarek.localhost:3001/api/v1/products', token);
    await expect(assertTenantPermission(req, 'sales.create')).resolves.toBeUndefined();
  });
});
