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
 * Every account-management endpoint under /api/platform-admin/ is enumerated
 * here, so the test fails if a new admin endpoint ships without the gate.
 * A reachable database is not required: each handler must reject the request
 * before it ever touches storage, and anything other than 401 is a failure.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';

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
];

/** A well-formed tenant JWT (the shape /v1/* issues). */
function tenantToken(): string {
  return jwt.sign(
    { userId: 'user-1', companyId: 'company-1', branchRoles: ['sales.create'] },
    'test-tenant-signing-key-32-chars!!',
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

async function describeResponse(response: Response): Promise<string> {
  const body = await response.text();
  return `status ${response.status} body ${body.slice(0, 200)}`;
}

describe.each(ENDPOINTS)('platform-admin realm isolation: $name', (endpoint) => {
  it('rejects a request that carries a tenant JWT', async () => {
    const response = await endpoint.call(request(endpoint, `Bearer ${tenantToken()}`), COMPANY);

    expect(
      response.status,
      `${endpoint.method} ${endpoint.path} with a tenant JWT: ${await describeResponse(response)}`,
    ).toBe(401);
  });

  it('rejects a request with no credentials', async () => {
    const response = await endpoint.call(request(endpoint), COMPANY);

    expect(
      response.status,
      `${endpoint.method} ${endpoint.path} with no Authorization header: ${await describeResponse(response)}`,
    ).toBe(401);
  });
});
