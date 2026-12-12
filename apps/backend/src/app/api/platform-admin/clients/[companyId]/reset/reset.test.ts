/**
 * Zeroing a client from the master panel.
 *
 * Under test: the preview counts what would go and lists the restore points,
 * the confirmation is the client id typed exactly, a reset records who did it,
 * and a reset whose backup failed leaves the shop untouched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../../../../lib/token';

const state = vi.hoisted(() => ({
  companies: [] as Record<string, any>[],
  orders: [] as Record<string, any>[],
  orderLines: [] as Record<string, any>[],
  closures: [] as Record<string, any>[],
  actions: [] as Record<string, any>[],
  admins: [] as Record<string, any>[],
  backup: { run: { id: 'run-1', ok: true, finishedAt: '2026-12-12T12:00:00.000Z' } } as {
    run: { id: string; ok: boolean; finishedAt?: string; error?: string } | null;
  },
}));

function matches(doc: Record<string, any>, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && '$in' in (expected as object)) {
      return ((expected as { $in: unknown[] }).$in ?? []).includes(actual);
    }
    return actual === expected;
  });
}

function fakeDb() {
  const tables: Record<string, Record<string, any>[]> = {
    companies: state.companies,
    orders: state.orders,
    order_lines: state.orderLines,
    period_closures: state.closures,
    platform_admin_actions: state.actions,
    platform_admins: state.admins,
  };
  const api = (name: string) => {
    const rows = (tables[name] ??= []);
    return {
      find: (query: Record<string, any> = {}) => ({
        toArray: async () => rows.filter((row) => matches(row, query)),
        sort: () => ({
          limit: () => ({ toArray: async () => rows.filter((row) => matches(row, query)) }),
        }),
      }),
      findOne: async (query: Record<string, any> = {}) =>
        rows.find((row) => matches(row, query)) ?? null,
      countDocuments: async (query: Record<string, any> = {}) =>
        rows.filter((row) => matches(row, query)).length,
      insertOne: async (row: Record<string, any>) => {
        rows.push(row);
        return { acknowledged: true };
      },
      updateOne: async (query: Record<string, any>, update: Record<string, any>) => {
        const row = rows.find((candidate) => matches(candidate, query));
        if (row) Object.assign(row, update.$set ?? {});
        return { acknowledged: true, matchedCount: row ? 1 : 0 };
      },
      deleteMany: async (query: Record<string, any> = {}) => {
        const keep = rows.filter((row) => !matches(row, query));
        const deletedCount = rows.length - keep.length;
        rows.length = 0;
        rows.push(...keep);
        return { acknowledged: true, deletedCount };
      },
    };
  };
  return { collection: api };
}

vi.mock('../../../../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));
vi.mock('../../../../../../lib/backup/rolling-backup', () => ({
  getRollingBackupService: () => ({
    run: async () => state.backup,
  }),
}));

import { GET, POST } from './route';

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

function adminRequest(method = 'GET', body?: unknown, query = ''): NextRequest {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-founder' });
  return new NextRequest(
    `http://localhost/api/platform-admin/clients/company-1/reset${query}`,
    {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  state.companies.length = 0;
  state.orders.length = 0;
  state.orderLines.length = 0;
  state.closures.length = 0;
  state.actions.length = 0;
  state.admins.length = 0;
  state.backup = { run: { id: 'run-1', ok: true, finishedAt: '2026-12-12T12:00:00.000Z' } };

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
  state.orders.push(
    { _id: 'o1', company_id: 'company-1' },
    { _id: 'o2', company_id: 'company-1' },
  );
  state.orderLines.push(
    { _id: 'l1', company_id: 'company-1', order_id: 'o1' },
    { _id: 'l2', company_id: 'company-1', order_id: 'o2' },
  );
});

describe('the master panel previews a reset', () => {
  it('counts what would go and lists the restore points', async () => {
    state.closures.push({
      _id: 'closure-1',
      company_id: 'company-1',
      closed_at: new Date('2026-11-01T09:00:00Z'),
      scopes: ['sales'],
      rows_erased: 41,
      backup_run_id: 'run-0',
      backup_at: '2026-11-01T09:00:00Z',
      actor_id: 'admin-founder',
      actor_source: 'platform',
      reason: 'season end',
    });

    const response = await GET(adminRequest('GET', undefined, '?scopes=sales'), COMPANY);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.companyName).toBe('Nady Market');
    const sales = body.data.preview.scopes.find((scope: { scope: string }) => scope.scope === 'sales');
    expect(sales.rows).toBe(4);
    expect(body.data.restorePoints).toHaveLength(1);
    expect(body.data.restorePoints[0]).toMatchObject({
      closureId: 'closure-1',
      rowsErased: 41,
      backupRunId: 'run-0',
    });
  });
});

describe('the master panel runs a reset', () => {
  it('refuses a confirmation that is not the client id', async () => {
    const response = await POST(
      adminRequest('POST', { scopes: ['sales'], reason: 'starting over', confirmCompanyId: 'nady-market' }),
      COMPANY,
    );
    expect(response.status).toBe(400);
    expect(state.orders).toHaveLength(2);
  });

  it('erases, records the actor and keeps the restore point', async () => {
    const response = await POST(
      adminRequest('POST', { scopes: ['sales'], reason: 'starting over', confirmCompanyId: 'company-1' }),
      COMPANY,
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.reset.rows).toBe(4);
    expect(state.orders).toHaveLength(0);
    expect(state.orderLines).toHaveLength(0);
    expect(state.closures).toHaveLength(1);
    expect(state.closures[0]).toMatchObject({
      company_id: 'company-1',
      scopes: ['sales'],
      actor_source: 'platform',
      backup_run_id: 'run-1',
    });
    expect(state.actions).toHaveLength(1);
    expect(state.actions[0].action).toBe('client_data_reset');
    expect(state.actions[0].admin_id).toBe('admin-founder');
  });

  it('erases nothing when the backup did not land', async () => {
    state.backup = { run: { id: 'run-2', ok: false, error: 'disk full' } };
    const response = await POST(
      adminRequest('POST', { scopes: ['sales'], reason: 'starting over', confirmCompanyId: 'company-1' }),
      COMPANY,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(state.orders).toHaveLength(2);
    expect(state.actions).toHaveLength(0);
  });
});
