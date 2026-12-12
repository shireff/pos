/**
 * The printing section and the read-only health view.
 *
 * Printing: the section must exist and be gated, but must not invent settings
 * the print lane has not described yet.
 * Health: it reads the client's own device and sync rows and offers no way to
 * change anything.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../../lib/token';

const state = vi.hoisted(() => ({
  companies: [
    { _id: 'company-1', name: 'Cairo Corner Market', created_at: new Date('2026-01-01') },
  ] as Record<string, any>[],
  devices: [] as Record<string, any>[],
  lastSyncedAt: null as Date | null,
  admins: [
    {
      _id: 'admin-founder',
      email: 'founder@example.test',
      password_hash: 'scrypt$stub',
      role: 'super_admin',
      mfa_secret: 'JBSWY3DPEHPK3PXP',
      is_active: true,
      created_at: new Date('2026-01-01'),
      updated_at: new Date('2026-01-01'),
    },
  ] as Record<string, any>[],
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

function fakeDb() {
  const tables: Record<string, Record<string, any>[]> = {
    companies: state.companies,
    devices: state.devices,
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
      };
    },
  };
}

vi.mock('../../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-sync', () => ({
  MongoOutboxRepository: class {
    public async lastSyncedAt(): Promise<Date | null> {
      return state.lastSyncedAt;
    }
    public async countPending(): Promise<number> {
      return 0;
    }
  },
  MongoInboxRepository: class {},
}));

import { GET as getPrinting, PATCH as patchPrinting } from './[companyId]/printing/route';
import { GET as getHealth } from './[companyId]/health/route';

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

function request(method = 'GET'): NextRequest {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-founder' });
  return new NextRequest('http://localhost/api/platform-admin/clients/company-1', {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: method === 'PATCH' ? JSON.stringify({ anything: true }) : undefined,
  });
}

describe('printing section', () => {
  it('returns the shell with no invented fields and names who owns the shape', async () => {
    const response = await getPrinting(request(), COMPANY);
    expect(response.status).toBe(200);

    const printing = (await response.json()).data.printing;
    expect(printing.status).toBe('pending-print-lane');
    expect(printing.pendingSource).toBe('print-lane');
    expect(printing.fields).toEqual([]);
    expect(printing.values).toBeNull();
  });

  it('refuses to write a shape that has not been reported', async () => {
    const response = await patchPrinting(request('PATCH'), COMPANY);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('PRINT_SETTINGS_SHAPE_PENDING');
  });
});

describe('client health', () => {
  it('reports reachability and last sync from the client’s own rows', async () => {
    state.devices = [
      { _id: 'dev-1', company_id: 'company-1', is_revoked: false, last_seen_at: new Date() },
      {
        _id: 'dev-2',
        company_id: 'company-1',
        is_revoked: false,
        last_seen_at: new Date(Date.now() - 60 * 60 * 1000),
      },
      {
        _id: 'dev-3',
        company_id: 'company-1',
        is_revoked: true,
        last_seen_at: new Date(Date.now() - 60 * 60 * 1000),
      },
    ];
    state.lastSyncedAt = new Date('2026-03-01T10:00:00.000Z');

    const response = await getHealth(request(), COMPANY);
    expect(response.status).toBe(200);

    const health = (await response.json()).data.health;
    expect(health.reachable).toBe(true);
    expect(health.activeTerminals).toBe(2);
    expect(health.lastSyncedAt).toBe('2026-03-01T10:00:00.000Z');
    expect(health.readOnly).toBe(true);
  });

  it('says the version is unreported rather than inventing one', async () => {
    state.devices = [];
    state.lastSyncedAt = null;

    const health = (await (await getHealth(request(), COMPANY)).json()).data.health;
    expect(health.version).toBeNull();
    expect(health.versionSource).toBe('unreported');
    expect(health.reachable).toBe(false);
  });

  it('404s for a client that does not exist', async () => {
    const response = await getHealth(request(), {
      params: Promise.resolve({ companyId: 'company-404' }),
    });
    expect(response.status).toBe(404);
  });
});
