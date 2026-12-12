/**
 * Phase 20 — Security audit: realm isolation at the route boundary.
 *
 * Rules under test:
 *   - docs/Security.md §11.1: a tenant token "is never accepted by any
 *     `/v1/*` tenant endpoint", and the Platform Admin surface is a separate
 *     authentication realm.
 *   - Phase 20 TODO, Security Audit Checklist: "Tenant JWT rejected by every
 *     /v1/platform-admin/* endpoint — automated test."
 *
 * Every endpoint under /api/platform-admin/ is enumerated here, so the test
 * fails if a new admin endpoint ships without the gate.
 * A reachable database is not required: each handler must reject the request
 * before it ever touches storage, and anything other than 401 is a failure.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import { PlatformAdminTokenIssuer } from '../../../lib/token';

// ─── Storage is stubbed so a 401 can only come from an auth check ────────────

vi.mock('../../../lib/cloud-db', () => {
  const cursor = {
    toArray: async () => [],
    project: () => cursor,
    sort: () => cursor,
    limit: () => cursor,
  };
  const collection = () => ({
    findOne: async () => null,
    find: () => cursor,
    insertOne: async () => ({ acknowledged: true }),
    updateOne: async () => ({ acknowledged: true }),
    deleteOne: async () => ({ acknowledged: true }),
  });
  return { getMongoDb: async () => ({ collection }) };
});

import { GET as listAccounts } from './accounts/route';
import { GET as getAccount } from './accounts/[companyId]/route';
import { PATCH as changePlan } from './accounts/[companyId]/plan/route';
import { POST as reactivate } from './accounts/[companyId]/reactivate/route';
import { POST as suspend } from './accounts/[companyId]/suspend/route';
import { POST as extendTrial } from './accounts/[companyId]/trial/extend/route';
import { GET as listClients } from './clients/route';
import { GET as getClient } from './clients/[companyId]/route';
import { GET as getPosLimits, PATCH as setPosLimits } from './clients/[companyId]/pos-limits/route';
import { GET as getPrinting, PATCH as setPrinting } from './clients/[companyId]/printing/route';
import { GET as getHealth } from './clients/[companyId]/health/route';
import { GET as listClientUsers, POST as createClientUser } from './clients/[companyId]/users/route';
import { PATCH as changeClientUserRole } from './clients/[companyId]/users/[userId]/route';
import { GET as getReset, POST as runReset } from './clients/[companyId]/reset/route';
import {
  GET as getTenderTypes,
  PATCH as setTenderTypes,
} from './clients/[companyId]/tender-types/route';

type Handler = (
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
) => Promise<Response>;

interface Endpoint {
  name: string;
  method: string;
  path: string;
  body?: unknown;
  call: Handler;
}

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

const ENDPOINTS: Endpoint[] = [
  {
    name: 'list accounts',
    method: 'GET',
    path: '/api/platform-admin/accounts',
    call: listAccounts as unknown as Handler,
  },
  {
    name: 'get account',
    method: 'GET',
    path: '/api/platform-admin/accounts/company-1',
    call: getAccount as unknown as Handler,
  },
  {
    name: 'change plan',
    method: 'PATCH',
    path: '/api/platform-admin/accounts/company-1/plan',
    body: { planId: 'pro', reason: 'support ticket 42' },
    call: changePlan as unknown as Handler,
  },
  {
    name: 'reactivate account',
    method: 'POST',
    path: '/api/platform-admin/accounts/company-1/reactivate',
    body: { reason: 'support ticket 42' },
    call: reactivate as unknown as Handler,
  },
  {
    name: 'suspend account',
    method: 'POST',
    path: '/api/platform-admin/accounts/company-1/suspend',
    body: { reason: 'support ticket 42' },
    call: suspend as unknown as Handler,
  },
  {
    name: 'extend trial',
    method: 'POST',
    path: '/api/platform-admin/accounts/company-1/trial/extend',
    body: { newTrialEndsAt: '2027-01-01T00:00:00.000Z', reason: 'support ticket 42' },
    call: extendTrial as unknown as Handler,
  },
  {
    name: 'list clients',
    method: 'GET',
    path: '/api/platform-admin/clients',
    call: listClients as unknown as Handler,
  },
  {
    name: 'get client',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1',
    call: getClient as unknown as Handler,
  },
  {
    name: 'get pos limits',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1/pos-limits',
    call: getPosLimits as unknown as Handler,
  },
  {
    name: 'get printing',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1/printing',
    call: getPrinting as unknown as Handler,
  },
  {
    name: 'set printing',
    method: 'PATCH',
    path: '/api/platform-admin/clients/company-1/printing',
    body: { anything: true },
    call: setPrinting as unknown as Handler,
  },
  {
    name: 'list client users',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1/users',
    call: listClientUsers as unknown as Handler,
  },
  {
    name: 'create client user',
    method: 'POST',
    path: '/api/platform-admin/clients/company-1/users',
    body: { name: 'x', email: 'x@y.test', password: 'long-enough', roleId: 'r', reason: 'x' },
    call: createClientUser as unknown as Handler,
  },
  {
    name: 'change client user role',
    method: 'PATCH',
    path: '/api/platform-admin/clients/company-1/users/user-1',
    body: { roleId: 'r', reason: 'x' },
    call: changeClientUserRole as unknown as Handler,
  },
  {
    name: 'get client payment methods',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1/tender-types',
    call: getTenderTypes as unknown as Handler,
  },
  {
    name: 'set client payment methods',
    method: 'PATCH',
    path: '/api/platform-admin/clients/company-1/tender-types',
    body: { tenderTypes: ['cash'], reason: 'x' },
    call: setTenderTypes as unknown as Handler,
  },
  {
    name: 'preview a client reset',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1/reset',
    call: getReset as unknown as Handler,
  },
  {
    name: 'reset a client',
    method: 'POST',
    path: '/api/platform-admin/clients/company-1/reset',
    body: { scopes: ['sales'], reason: 'x', confirmCompanyId: 'company-1' },
    call: runReset as unknown as Handler,
  },
  {
    name: 'get client health',
    method: 'GET',
    path: '/api/platform-admin/clients/company-1/health',
    call: getHealth as unknown as Handler,
  },
  {
    name: 'set pos limits',
    method: 'PATCH',
    path: '/api/platform-admin/clients/company-1/pos-limits',
    body: { allowedPosTerminals: 2, allowMultiplePos: true, reason: 'support ticket 42' },
    call: setPosLimits as unknown as Handler,
  },
];

/**
 * The tenant signing key has to be in the environment before `lib/token.ts`
 * loads, because it captures the key in a module-level constant.
 */
const TENANT_SIGNING_KEY = vi.hoisted(() => {
  const key = 'test-tenant-signing-key-32-chars!!';
  process.env.JWT_SECRET = key;
  return key;
});

/** A well-formed tenant JWT (the shape /v1/* issues). */
function tenantToken(): string {
  return jwt.sign(
    {
      userId: 'user-1',
      companyId: 'company-1',
      tenantSlug: 'test-tenant',
      branchRoles: ['sales.create'],
    },
    TENANT_SIGNING_KEY,
    { expiresIn: '15m' },
  );
}

function request(endpoint: Endpoint, authorization?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (authorization) headers.authorization = authorization;
  return new NextRequest(`http://localhost${endpoint.path}`, {
    method: endpoint.method,
    headers,
    body: endpoint.body === undefined ? undefined : JSON.stringify(endpoint.body),
  });
}

/** The API error code carried by an already-read response body. */
function errorCodeOf(bodyText: string): string {
  try {
    return (JSON.parse(bodyText) as { error?: { code?: string } }).error?.code ?? 'NO_CODE';
  } catch {
    return 'UNPARSEABLE';
  }
}

describe.each(ENDPOINTS)('platform-admin realm isolation: $name', (endpoint) => {
  it('rejects a request that carries a tenant JWT', async () => {
    const response = await endpoint.call(request(endpoint, `Bearer ${tenantToken()}`), COMPANY);
    const body = await response.text();

    expect(
      response.status,
      `${endpoint.method} ${endpoint.path} with a tenant JWT: status ${response.status} body ${body.slice(0, 200)}`,
    ).toBe(401);

    // Not a generic 401: the console can tell a tenant session apart from a
    // missing or corrupt admin credential.
    expect(errorCodeOf(body)).toBe('TENANT_TOKEN_ON_PLATFORM_ROUTE');
  });

  it('rejects a request with no credentials', async () => {
    const response = await endpoint.call(request(endpoint), COMPANY);
    const body = await response.text();

    expect(
      response.status,
      `${endpoint.method} ${endpoint.path} with no Authorization header: status ${response.status} body ${body.slice(0, 200)}`,
    ).toBe(401);

    expect(errorCodeOf(body)).toBe('PLATFORM_ADMIN_TOKEN_MISSING');
  });
});

describe('the reverse direction: tenant routes refuse a platform-admin token', () => {
  it('rejects an admin token on a tenant endpoint with a tenant-realm 401', async () => {
    const { GET: getSubscription } = await import('../subscription/route');
    const adminToken = new PlatformAdminTokenIssuer().issueAdminAccessToken({
      adminId: 'admin-1',
    });

    const response = await getSubscription(
      new NextRequest('http://localhost/api/subscription', {
        headers: { authorization: `Bearer ${adminToken}` },
      }),
    );

    expect(response.status).toBe(401);
    expect(errorCodeOf(await response.text())).toBe('UNAUTHORIZED');
  });
});
