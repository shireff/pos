/**
 * Phase 20 — the Platform Admin audit trail must actually be written.
 *
 * Security.md §11.4 requires every Platform Admin mutation to append to
 * `platform_admin_actions`. The domain use cases already assembled a
 * PlatformAdminAction with the acting admin, the target company, the mandatory
 * reason and a before/after snapshot, but every route passed a no-op recorder,
 * so nothing was ever written anywhere.
 *
 * This test drives a real admin request through the route with a stub database
 * and asserts the row that lands in the collection.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../lib/token';

const state = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }));

const fakeDb = () => {
  const admin = {
    _id: 'admin-1',
    email: 'founder@example.test',
    password_hash: 'scrypt$stub',
    role: 'super_admin',
    mfa_secret: 'JBSWY3DPEHPK3PXP',
    is_active: true,
    failed_login_attempts: 0,
    locked_until: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  };
  const subscription = {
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

  const collection = (name: string) => ({
    findOne: async () => {
      if (name === 'platform_admins') return admin;
      if (name === 'subscriptions') return subscription;
      if (name === 'companies') return { _id: 'company-1', name: 'Test Shop' };
      return null;
    },
    find: () => ({ toArray: async () => [], sort: () => ({ toArray: async () => [] }) }),
    insertOne: async (row: Record<string, unknown>) => {
      if (name === 'platform_admin_actions') state.inserted.push(row);
      return { acknowledged: true };
    },
    updateOne: async () => ({ acknowledged: true, modifiedCount: 1 }),
  });

  return { collection };
};

vi.mock('../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));

import { POST as suspend } from './accounts/[companyId]/suspend/route';

function adminRequest(body: unknown): NextRequest {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-1' });
  return new NextRequest('http://localhost/api/platform-admin/accounts/company-1/suspend', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

describe('platform_admin_actions audit trail', () => {
  it('appends one row for a suspend, with actor, target, reason and snapshots', async () => {
    state.inserted.length = 0;

    const response = await suspend(adminRequest({ reason: 'chargeback investigation' }), {
      params: Promise.resolve({ companyId: 'company-1' }),
    });

    expect(response.status).toBe(200);
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({
      admin_id: 'admin-1',
      target_company_id: 'company-1',
      action: 'account_locked',
      reason: 'chargeback investigation',
    });
    // The before/after snapshots are recorded (the repository stores what the
    // domain action carries; this asserts the snapshot is there and describes
    // the subscription status, without pinning the encoding).
    expect(JSON.stringify(state.inserted[0].before_json)).toContain('status');
    expect(JSON.stringify(state.inserted[0].after_json)).toContain('status');
    expect(state.inserted[0].created_at).toBeInstanceOf(Date);
  });
});
