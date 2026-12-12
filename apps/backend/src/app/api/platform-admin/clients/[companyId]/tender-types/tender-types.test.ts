/**
 * Payment methods set from the master panel.
 *
 * The rules under test:
 *   - a client that has never been configured reads cash and card, the same
 *     default the till applies on its own copy of the row;
 *   - saving publishes the field to the client's machine, so the shop's till sees
 *     it without a restart;
 *   - a method the till cannot record, or an empty list, is refused;
 *   - a request that changes nothing publishes nothing and writes no audit row;
 *   - each real change is recorded against the acting administrator.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../../../../lib/token';

const state = vi.hoisted(() => ({
  companies: [] as Record<string, any>[],
  actions: [] as Record<string, any>[],
  admins: [] as Record<string, any>[],
}));

const published = vi.hoisted(() => [] as Record<string, unknown>[]);

function matches(doc: Record<string, any>, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$exists' in expected) return (actual !== undefined) === expected.$exists;
    }
    return actual === expected;
  });
}

function fakeDb() {
  const tables: Record<string, Record<string, any>[]> = {
    companies: state.companies,
    platform_admin_actions: state.actions,
    platform_admins: state.admins,
  };
  return {
    collection: (name: string) => {
      const rows = tables[name] ?? [];
      return {
        find: (query: Record<string, any> = {}) => ({
          toArray: async () => rows.filter((row) => matches(row, query)),
        }),
        findOne: async (query: Record<string, any> = {}) =>
          rows.find((row) => matches(row, query)) ?? null,
        insertOne: async (row: Record<string, any>) => {
          rows.push(row);
          return { acknowledged: true };
        },
        updateOne: async (query: Record<string, any>, update: Record<string, any>) => {
          const row = rows.find((r) => matches(r, query));
          if (row) Object.assign(row, update.$set ?? {});
          return { acknowledged: true, matchedCount: row ? 1 : 0 };
        },
      };
    },
  };
}

vi.mock('../../../../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));
vi.mock('../../../../../../lib/company-sync', async () => {
  const actual = await vi.importActual<typeof import('../../../../../../lib/company-sync')>(
    '../../../../../../lib/company-sync',
  );
  return {
    ...actual,
    publishCompanyUpdate: async (input: Record<string, unknown>) => {
      published.push(input);
      return true;
    },
  };
});

import { GET, PATCH } from './route';

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

function adminRequest(method = 'GET', body?: unknown): NextRequest {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-founder' });
  return new NextRequest('http://localhost/api/platform-admin/clients/company-1/tender-types', {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function seed(): void {
  state.companies.length = 0;
  state.actions.length = 0;
  state.admins.length = 0;
  published.length = 0;
  state.admins.push({
    _id: 'admin-founder',
    email: 'founder@example.test',
    password_hash: 'scrypt$stub',
    role: 'super_admin',
    mfa_secret: 'JBSWY3DPEHPK3PXP',
    is_active: true,
    created_at: new Date('2026-01-01'),
    updated_at: new Date('2026-01-01'),
  });
  state.companies.push({ _id: 'company-1', name: 'Nady Market' });
}

describe('reading the payment methods a client may offer', () => {
  it('reads cash and card for a client that has never been configured', async () => {
    seed();
    const response = await GET(adminRequest(), COMPANY);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.tenderTypes).toEqual(['cash', 'card']);
    expect(body.data.catalogue).toContain('instapay');
  });

  it('reads what was saved before', async () => {
    seed();
    state.companies[0].enabled_tender_types = ['cash', 'instapay'];
    const body = await (await GET(adminRequest(), COMPANY)).json();
    expect(body.data.tenderTypes).toEqual(['cash', 'instapay']);
  });
});

describe('saving the payment methods', () => {
  it('writes the field, publishes it to the client machine and records who did it', async () => {
    seed();
    const response = await PATCH(
      adminRequest('PATCH', { tenderTypes: ['cash', 'instapay'], reason: 'client asked for instapay' }),
      COMPANY,
    );
    expect(response.status).toBe(200);
    expect(state.companies[0].enabled_tender_types).toEqual(['cash', 'instapay']);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      companyId: 'company-1',
      fields: { enabled_tender_types: ['cash', 'instapay'] },
    });
    expect(state.actions).toHaveLength(1);
    expect(state.actions[0].action).toBe('tender_types_changed');
    expect(state.actions[0].admin_id).toBe('admin-founder');
    expect(state.actions[0].target_company_id).toBe('company-1');
    expect(state.actions[0].reason).toBe('client asked for instapay');
    expect(state.actions[0].before_json).toBe(JSON.stringify(['cash', 'card']));
    expect(state.actions[0].after_json).toBe(JSON.stringify(['cash', 'instapay']));
  });

  it('refuses a method the till cannot record', async () => {
    seed();
    const response = await PATCH(
      adminRequest('PATCH', { tenderTypes: ['cash', 'bitcoin'], reason: 'why not' }),
      COMPANY,
    );
    expect(response.status).toBe(400);
    expect(state.companies[0].enabled_tender_types).toBeUndefined();
    expect(published).toHaveLength(0);
  });

  it('refuses a shop with no way to be paid', async () => {
    seed();
    const response = await PATCH(adminRequest('PATCH', { tenderTypes: [], reason: 'none' }), COMPANY);
    expect(response.status).toBe(400);
    expect(state.actions).toHaveLength(0);
  });

  it('needs a reason, because the change is audited', async () => {
    seed();
    const response = await PATCH(adminRequest('PATCH', { tenderTypes: ['cash'] }), COMPANY);
    expect(response.status).toBe(400);
    expect(state.actions).toHaveLength(0);
  });

  it('publishes nothing when the list did not change', async () => {
    seed();
    state.companies[0].enabled_tender_types = ['cash', 'card'];
    const response = await PATCH(
      adminRequest('PATCH', { tenderTypes: ['card', 'cash'], reason: 'no-op' }),
      COMPANY,
    );
    const body = await response.json();
    expect(body.data.changed).toBe(false);
    expect(published).toHaveLength(0);
    expect(state.actions).toHaveLength(0);
  });
});
