/**
 * Every Platform Admin mutation must name the administrator who made it
 * (Security.md §11.4, BR-XCT-003).
 *
 * The routes used to resolve the actor with `findOne({ is_active: true })` —
 * the first active admin in the collection, whoever was calling — and fell back
 * to the literal string 'admin_demo' when no row matched. Both paths produce an
 * audit entry that looks complete and names the wrong person, which is worse
 * than a missing entry: it reads as proof of something that did not happen.
 *
 * These tests drive real requests through the suspend route with a stub
 * database that holds two active administrators, and assert the recorded actor
 * is the one the token was issued for.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../lib/token';

const state = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }));

interface AdminRow {
  _id: string;
  email: string;
  role: string;
  is_active: boolean;
}

const ADMINS: AdminRow[] = [
  { _id: 'admin-founder', email: 'founder@example.test', role: 'super_admin', is_active: true },
  { _id: 'admin-support', email: 'support@example.test', role: 'support', is_active: true },
  { _id: 'admin-retired', email: 'retired@example.test', role: 'support', is_active: false },
];

function adminDoc(row: AdminRow) {
  return {
    ...row,
    name: row.email.split('@')[0],
    password_hash: 'scrypt$stub',
    mfa_secret: 'JBSWY3DPEHPK3PXP',
    failed_login_attempts: 0,
    locked_until: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  };
}

const SUBSCRIPTION = {
  _id: 'sub-1',
  company_id: 'company-1',
  plan_id: 'pro',
  status: 'active',
  trial_started_at: new Date('2026-01-01T00:00:00.000Z'),
  trial_ends_at: new Date('2026-02-01T00:00:00.000Z'),
  activated_at: new Date('2026-01-02T00:00:00.000Z'),
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
};

const fakeDb = () => ({
  collection: (name: string) => ({
    findOne: async (query: Record<string, unknown> = {}) => {
      if (name === 'platform_admins') {
        const id = query._id;
        const row = ADMINS.find((a) => a._id === id);
        return row ? adminDoc(row) : null;
      }
      if (name === 'subscriptions') return SUBSCRIPTION;
      if (name === 'companies') return { _id: 'company-1', name: 'Test Shop' };
      return null;
    },
    find: () => ({ toArray: async () => [], sort: () => ({ toArray: async () => [] }) }),
    insertOne: async (row: Record<string, unknown>) => {
      if (name === 'platform_admin_actions') state.inserted.push(row);
      return { acknowledged: true };
    },
    updateOne: async () => ({ acknowledged: true, modifiedCount: 1 }),
  }),
});

vi.mock('../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));

import { POST as suspend } from './accounts/[companyId]/suspend/route';

function suspendRequest(adminId: string): NextRequest {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId });
  return new NextRequest('http://localhost/api/platform-admin/accounts/company-1/suspend', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason: 'chargeback investigation' }),
  });
}

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

describe('platform admin actor attribution', () => {
  it('records the admin the token was issued for, not the first active admin', async () => {
    state.inserted.length = 0;

    const response = await suspend(suspendRequest('admin-support'), COMPANY);

    expect(response.status).toBe(200);
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({
      admin_id: 'admin-support',
      target_company_id: 'company-1',
    });
  });

  it('refuses a token whose admin no longer exists instead of inventing an actor', async () => {
    state.inserted.length = 0;

    const response = await suspend(suspendRequest('admin-deleted'), COMPANY);

    expect(response.status).toBe(403);
    expect(state.inserted).toHaveLength(0);
  });

  it('refuses a deactivated admin and records nothing', async () => {
    state.inserted.length = 0;

    const response = await suspend(suspendRequest('admin-retired'), COMPANY);

    expect(response.status).toBe(403);
    expect(state.inserted).toHaveLength(0);
  });
});
