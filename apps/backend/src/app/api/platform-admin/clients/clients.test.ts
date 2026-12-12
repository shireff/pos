/**
 * The console's client list and point-of-sale limits.
 *
 * Two properties are under test:
 *   1. What the console shows is read from the client's own rows on every
 *      request — there is no copy, so an owner's change is visible at once.
 *   2. A limit change is written to the client's record and recorded against
 *      the administrator who made it.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../../lib/token';

const state = vi.hoisted(() => ({
  companies: [] as Record<string, any>[],
  subscriptions: [] as Record<string, any>[],
  plans: [] as Record<string, any>[],
  licenseKeys: [] as Record<string, any>[],
  licenses: [] as Record<string, any>[],
  devices: [] as Record<string, any>[],
  roles: [] as Record<string, any>[],
  assignments: [] as Record<string, any>[],
  users: [] as Record<string, any>[],
  admins: [] as Record<string, any>[],
  actions: [] as Record<string, any>[],
  licenceTerms: [] as Record<string, any>[],
}));

function matches(doc: Record<string, any>, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$in' in expected) return (expected.$in as unknown[]).includes(actual);
      if ('$ne' in expected) return actual !== expected.$ne;
    }
    return actual === expected;
  });
}

const TABLE: Record<string, keyof typeof state> = {
  companies: 'companies',
  subscriptions: 'subscriptions',
  subscription_plans: 'plans',
  license_keys: 'licenseKeys',
  licenses: 'licenses',
  devices: 'devices',
  roles: 'roles',
  user_branch_roles: 'assignments',
  users: 'users',
  platform_admins: 'admins',
  platform_admin_actions: 'actions',
};

function fakeDb() {
  return {
    collection: (name: string) => {
      const rows = state[TABLE[name]] as Record<string, any>[];
      return {
        find: (query: Record<string, any> = {}) => ({
          toArray: async () => rows.filter((row) => matches(row, query)),
        }),
        findOne: async (query: Record<string, any> = {}) =>
          rows.find((row) => matches(row, query)) ?? null,
        countDocuments: async (query: Record<string, any> = {}) =>
          rows.filter((row) => matches(row, query)).length,
        aggregate: (_pipeline: unknown[]) => ({
          toArray: async () => {
            const live = state.devices.filter((d) => d.is_revoked !== true);
            const counts = new Map<string, number>();
            for (const device of live) {
              counts.set(device.company_id, (counts.get(device.company_id) ?? 0) + 1);
            }
            return [...counts.entries()].map(([id, count]) => ({ _id: id, count }));
          },
        }),
        updateOne: async (query: Record<string, any>, update: Record<string, any>) => {
          const row = rows.find((r) => matches(r, query));
          if (!row) return { acknowledged: true, matchedCount: 0 };
          Object.assign(row, update.$set ?? {});
          return { acknowledged: true, matchedCount: 1 };
        },
        insertOne: async (row: Record<string, any>) => {
          rows.push(row);
          return { acknowledged: true };
        },
      };
    },
  };
}

vi.mock('../../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));

/**
 * The licence domain is the licensing lane's, and it has its own tests. Here it
 * is a fake that keeps the one licence document the console reads, so this file
 * tests the console's wiring: the limit it shows and the limit it writes are
 * the licence's.
 */
vi.mock('../../../../lib/license-deps', async () => {
  const { License } = await import('@packages/domain-billing');
  const toLicense = (doc: Record<string, any>) =>
    License.reconstitute({
      id: String(doc._id),
      companyId: String(doc.company_id),
      licenseNumber: String(doc.license_number),
      issuedBy: String(doc.issued_by),
      issuedAt: new Date(doc.issued_at).toISOString(),
      validFrom: new Date(doc.valid_from).toISOString(),
      validTo: new Date(doc.valid_to).toISOString(),
      status: doc.status,
      licenseName: doc.license_name ?? null,
      pointsOfSaleLimit: Number(doc.points_of_sale_limit),
      allowMultiplePos: Boolean(doc.allow_multiple_pos),
      approvedAt: doc.approved_at ? new Date(doc.approved_at).toISOString() : null,
      approvedBy: doc.approved_by ?? null,
      notes: doc.notes ?? null,
      createdAt: new Date(doc.created_at).toISOString(),
      updatedAt: new Date(doc.updated_at).toISOString(),
    });

  return {
    getLicenseDeps: () => ({
      licenses: {
        findByCompany: async (companyId: string) =>
          state.licenses.filter((l) => l.company_id === companyId).map(toLicense),
      },
      updateLicenseTerms: {
        execute: async ({ licenseId, patch, by, reason }: any) => {
          const licence = state.licenses.find((l) => l._id === licenseId);
          if (!licence) throw new Error('license not found');
          licence.points_of_sale_limit = patch.pointsOfSaleLimit;
          licence.allow_multiple_pos = patch.allowMultiplePos;
          licence.updated_at = new Date();
          state.licenceTerms.push({ licenseId, by, reason, patch });
          return toLicense(licence);
        },
      },
    }),
  };
});

import { GET as listClients } from './route';
import { GET as getPosLimits, PATCH as patchPosLimits } from './[companyId]/pos-limits/route';
import { GET as getClient } from './[companyId]/route';

function adminToken(adminId = 'admin-founder'): string {
  return new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId });
}

function request(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const COMPANY = (companyId = 'company-1') => ({ params: Promise.resolve({ companyId }) });

function seed() {
  state.companies.length = 0;
  state.subscriptions.length = 0;
  state.plans.length = 0;
  state.licenseKeys.length = 0;
  state.licenses.length = 0;
  state.devices.length = 0;
  state.roles.length = 0;
  state.assignments.length = 0;
  state.users.length = 0;
  state.actions.length = 0;
  state.licenses.length = 0;
  state.licenceTerms.length = 0;

  state.admins.push({
    _id: 'admin-founder',
    email: 'founder@example.test',
    password_hash: 'scrypt$stub',
    role: 'super_admin',
    mfa_secret: 'JBSWY3DPEHPK3PXP',
    is_active: true,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  });

  state.companies.push(
    {
      _id: 'company-1',
      name: 'Cairo Corner Market',
      business_type: 'grocery',
      slug: 'cairo-corner',
      created_at: new Date('2026-01-01T00:00:00.000Z'),
    },
    {
      _id: 'company-2',
      name: 'Nile Pharmacy',
      business_type: 'pharmacy',
      created_at: new Date('2026-02-01T00:00:00.000Z'),
    },
  );

  state.subscriptions.push(
    {
      _id: 'sub-1',
      company_id: 'company-1',
      plan_id: 'pro',
      status: 'active',
      trial_started_at: new Date('2026-01-01T00:00:00.000Z'),
      trial_ends_at: new Date('2026-01-15T00:00:00.000Z'),
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      updated_at: new Date('2026-01-01T00:00:00.000Z'),
    },
    {
      _id: 'sub-2',
      company_id: 'company-2',
      plan_id: null,
      status: 'trialing',
      trial_started_at: new Date('2026-02-01T00:00:00.000Z'),
      trial_ends_at: new Date('2099-01-01T00:00:00.000Z'),
      created_at: new Date('2026-02-01T00:00:00.000Z'),
      updated_at: new Date('2026-02-01T00:00:00.000Z'),
    },
  );

  state.plans.push({
    _id: 'plan-pro',
    code: 'pro',
    name: 'Pro',
    monthlyPriceEgp: 15,
    featureFlags: { aiAssistant: true, ocr: true, fraudDetection: true, customRoles: true, branchLimit: 5, userLimit: 20 },
    isActive: true,
  });

  state.licenses.push({
    _id: 'lic-1',
    company_id: 'company-1',
    license_number: 'LIC-2026-ABCD1234',
    issued_by: 'admin-founder',
    issued_at: new Date('2026-01-02T00:00:00.000Z'),
    valid_from: new Date('2026-01-02T00:00:00.000Z'),
    valid_to: new Date('2099-01-01T00:00:00.000Z'),
    status: 'active',
    license_name: 'Cairo Corner Market',
    points_of_sale_limit: 3,
    allow_multiple_pos: true,
    approved_at: new Date('2026-01-02T00:00:00.000Z'),
    approved_by: 'admin-founder',
    notes: null,
    created_at: new Date('2026-01-02T00:00:00.000Z'),
    updated_at: new Date('2026-01-02T00:00:00.000Z'),
  });

  state.licenseKeys.push({
    _id: 'lic-1',
    company_id: 'company-1',
    key_hash: 'hashed',
    activated_at: new Date('2026-01-02T00:00:00.000Z'),
    last_validated_at: new Date('2026-03-01T00:00:00.000Z'),
    grace_period_ends_at: null,
  });

  state.devices.push(
    { _id: 'dev-1', company_id: 'company-1', is_revoked: false },
    { _id: 'dev-2', company_id: 'company-1', is_revoked: false },
    { _id: 'dev-3', company_id: 'company-1', is_revoked: true },
  );

  // company-1 has an Owner; company-2 does not.
  state.roles.push({ _id: 'role-owner-1', company_id: 'company-1', name: 'Owner' });
  state.assignments.push({ user_id: 'user-1', branch_id: 'branch-1', role_id: 'role-owner-1' });
  state.users.push({ _id: 'user-1', company_id: 'company-1', name: 'Owner One' });
}

describe('GET /api/platform-admin/clients', () => {
  it('lists every client with its live status and licence state', async () => {
    seed();

    const response = await listClients(request('/api/platform-admin/clients', { token: adminToken() }));
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.data.clients).toHaveLength(2);
    const [cairo, nile] = body.data.clients;
    expect(cairo.name).toBe('Cairo Corner Market');
    expect(cairo.subscription).toMatchObject({ status: 'active', planId: 'pro', entitlement: 'plan' });
    expect(cairo.licenseKey).toMatchObject({ present: true, withinGracePeriod: false });
    expect(cairo.tenant).toMatchObject({ slug: 'cairo-corner', hasOwnerUser: true, provisioningComplete: true });
    // Three device rows, one revoked: the console counts terminals that exist.
    expect(cairo.posTerminals.registered).toBe(2);
    expect(cairo.posTerminals).toMatchObject({
      allowedPosTerminals: 3,
      allowMultiplePos: true,
      effectivePosTerminals: 3,
      isConfigured: true,
      source: 'license',
      remaining: 1,
    });
    expect(nile.subscription).toMatchObject({ status: 'trialing', entitlement: 'full' });
  });

  it('shows a client with no slug and no owner as an incomplete creation', async () => {
    seed();

    const response = await listClients(request('/api/platform-admin/clients', { token: adminToken() }));
    const nile = (await response.json()).data.clients.find(
      (c: { companyId: string }) => c.companyId === 'company-2',
    );

    expect(nile.tenant).toEqual({ slug: null, hasOwnerUser: false, provisioningComplete: false });
  });

  it('reflects a change made on the client side on the next request', async () => {
    seed();
    state.companies[0].name = 'Cairo Corner Market (renamed by owner)';

    const response = await listClients(request('/api/platform-admin/clients', { token: adminToken() }));
    const cairo = (await response.json()).data.clients[0];

    expect(cairo.name).toBe('Cairo Corner Market (renamed by owner)');
  });

  it('filters by search and by status', async () => {
    seed();

    const bySearch = await listClients(
      request('/api/platform-admin/clients?search=nile', { token: adminToken() }),
    );
    expect((await bySearch.json()).data.clients.map((c: { name: string }) => c.name)).toEqual([
      'Nile Pharmacy',
    ]);

    const byStatus = await listClients(
      request('/api/platform-admin/clients?status=active', { token: adminToken() }),
    );
    expect((await byStatus.json()).data.clients.map((c: { name: string }) => c.name)).toEqual([
      'Cairo Corner Market',
    ]);
  });
});

describe('point-of-sale limits', () => {
  it('reports the limit the client licence carries', async () => {
    seed();

    const response = await getPosLimits(request('/x', { token: adminToken() }), COMPANY());
    const limits = (await response.json()).data.posTerminals;

    expect(limits).toMatchObject({
      allowedPosTerminals: 3,
      allowMultiplePos: true,
      effectivePosTerminals: 3,
      isConfigured: true,
      source: 'license',
    });
  });

  it('shows a single terminal and no configuration for a client with no licence', async () => {
    seed();

    const response = await getPosLimits(request('/x', { token: adminToken() }), COMPANY('company-2'));
    const limits = (await response.json()).data.posTerminals;

    expect(limits).toMatchObject({
      allowedPosTerminals: 1,
      allowMultiplePos: false,
      effectivePosTerminals: 1,
      isConfigured: false,
    });
  });

  it('refuses to set a limit on a client with no licence in force', async () => {
    seed();

    const response = await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken(),
        body: { allowedPosTerminals: 2, allowMultiplePos: true, reason: 'new registers' },
      }),
      COMPANY('company-2'),
    );

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('CLIENT_WITHOUT_LICENSE');
    expect(state.actions).toHaveLength(0);
  });

  it('writes the limit onto the client record and audits the real actor', async () => {
    seed();

    const response = await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken('admin-founder'),
        body: { allowedPosTerminals: 4, allowMultiplePos: true, reason: 'paid for four registers' },
      }),
      COMPANY(),
    );

    const body = await response.json();
    expect(body, JSON.stringify(body)).toMatchObject({ success: true });
    expect(response.status).toBe(200);
    const limits = body.data.posTerminals;
    expect(limits).toMatchObject({
      allowedPosTerminals: 4,
      allowMultiplePos: true,
      effectivePosTerminals: 4,
      isConfigured: true,
      remaining: 2,
    });

    // One value, on the client's licence — the same one device registration reads.
    expect(state.licenses[0]).toMatchObject({
      points_of_sale_limit: 4,
      allow_multiple_pos: true,
    });
    expect(state.companies[0].pos_limits).toBeUndefined();
    expect(state.licenceTerms).toHaveLength(1);
    expect(state.licenceTerms[0]).toMatchObject({
      licenseId: 'lic-1',
      by: 'admin-founder',
      reason: 'paid for four registers',
      patch: { pointsOfSaleLimit: 4, allowMultiplePos: true },
    });

    expect(state.actions).toHaveLength(1);
    expect(state.actions[0]).toMatchObject({
      admin_id: 'admin-founder',
      target_company_id: 'company-1',
      action: 'pos_limits_changed',
      reason: 'paid for four registers',
    });
  });

  it('caps the effective number at one while multiple terminals are not permitted', async () => {
    seed();

    const response = await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken(),
        body: { allowedPosTerminals: 6, allowMultiplePos: false, reason: 'single register licence' },
      }),
      COMPANY(),
    );

    expect((await response.json()).data.posTerminals).toMatchObject({
      allowedPosTerminals: 6,
      allowMultiplePos: false,
      effectivePosTerminals: 1,
    });
  });

  it('writes no audit row when the request changes nothing', async () => {
    seed();
    await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken(),
        body: { allowedPosTerminals: 2, allowMultiplePos: true, reason: 'first set' },
      }),
      COMPANY(),
    );
    state.actions.length = 0;

    const response = await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken(),
        body: { allowedPosTerminals: 2, allowMultiplePos: true, reason: 'same again' },
      }),
      COMPANY(),
    );

    expect((await response.json()).data.changed).toBe(false);
    expect(state.actions).toHaveLength(0);
  });

  it('rejects a missing reason and an invalid count', async () => {
    seed();

    const noReason = await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken(),
        body: { allowedPosTerminals: 2, allowMultiplePos: true },
      }),
      COMPANY(),
    );
    expect(noReason.status).toBe(400);

    const negative = await patchPosLimits(
      request('/x', {
        method: 'PATCH',
        token: adminToken(),
        body: { allowedPosTerminals: 0, allowMultiplePos: true, reason: 'x' },
      }),
      COMPANY(),
    );
    expect(negative.status).toBe(400);
    expect(state.actions).toHaveLength(0);
  });

  it('returns 404 for a client that does not exist', async () => {
    seed();

    const response = await getClient(request('/x', { token: adminToken() }), COMPANY('company-404'));
    expect(response.status).toBe(404);
  });
});
