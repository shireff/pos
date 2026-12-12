/**
 * Phase 20 — device revocation is a real surface, and it is audited
 * (docs/Security.md §5 "device registration/revocation", §6.1).
 *
 * Revocation was listed in §5 with no route behind it: the permission code and
 * the Device.revoke() domain method existed, but nothing exposed them, so the
 * catalog entry described an action no user could take. This route is that
 * surface, scoped to the caller's company and recorded once per revocation.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  recorded: [] as Record<string, unknown>[],
  device: null as Record<string, unknown> | null,
  saved: [] as Record<string, unknown>[],
  manyUpdated: [] as Record<string, unknown>[],
}));

vi.mock('../../../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
  recordAuditEntryFor: async (_identity: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
}));

const fakeCollection = () => ({
  findOne: async () => state.device,
  find: () => ({
    toArray: async () => (state.device ? [state.device] : []),
    sort: () => ({ toArray: async () => (state.device ? [state.device] : []) }),
  }),
  updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
    state.saved.push({ filter, update });
    return { acknowledged: true };
  },
  updateMany: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
    state.manyUpdated.push({ filter, update });
    return { acknowledged: true, modifiedCount: 2 };
  },
  insertOne: async () => ({ acknowledged: true }),
});

vi.mock('../../../../../lib/cloud-db', () => ({ getMongoDb: async () => ({ collection: fakeCollection }) }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => ({ collection: fakeCollection }),
  MongoConnection: class {},
}));

import { POST } from './route';
import { authHeaders } from '../../../../../test-support/auth-token';

function deviceDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'device-1',
    company_id: 'company-1',
    device_type: 'android',
    device_fingerprint: 'fp-abc',
    registered_at: new Date('2026-01-01T00:00:00.000Z'),
    last_seen_at: new Date('2026-01-02T00:00:00.000Z'),
    is_revoked: false,
    ...overrides,
  };
}

function revokeRequest(permissions: string[] = ['sync.device.revoke']): NextRequest {
  return new NextRequest('http://localhost/api/devices/device-1/revoke', {
    method: 'POST',
    headers: authHeaders(permissions),
  });
}

const params = Promise.resolve({ id: 'device-1' });

describe('POST /api/devices/:id/revoke', () => {
  beforeEach(() => {
    state.recorded.length = 0;
    state.saved.length = 0;
    state.manyUpdated.length = 0;
    state.device = deviceDoc();
  });

  it('revokes the device and records device.revoked with the before/after state', async () => {
    const response = await POST(revokeRequest(), { params });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.device).toMatchObject({ id: 'device-1', isRevoked: true });

    // The stored document is what actually blocks sync; a response alone proves nothing.
    expect(state.saved).toHaveLength(1);
    expect((state.saved[0].update as { $set: Record<string, unknown> }).$set.is_revoked).toBe(true);

    const entry = state.recorded.find((r) => r.actionCode === 'device.revoked');
    expect(entry).toBeDefined();
    expect(entry?.entityType).toBe('device');
    expect(entry?.entityId).toBe('device-1');
    expect(entry?.before).toMatchObject({ isRevoked: false });
    expect(entry?.after).toMatchObject({ isRevoked: true, sessionsEnded: 2 });

    // Revoking the device ends the sessions opened on it. A revoked terminal that
    // keeps a live refresh token would get a new access token on its next refresh,
    // which is exactly what a revocation must prevent.
    expect(state.manyUpdated).toHaveLength(1);
    expect(state.manyUpdated[0].filter).toMatchObject({ device_id: 'device-1', revoked_at: null });
    expect(body.data.sessionsEnded).toBe(2);
  });

  it('refuses a caller without sync.device.revoke and changes nothing', async () => {
    const response = await POST(revokeRequest(['sales.view']), { params });

    expect(response.status).toBe(403);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });

  it("answers 404 for another company's device and leaves it revoked-free", async () => {
    state.device = deviceDoc({ company_id: 'company-2' });

    const response = await POST(revokeRequest(), { params });

    expect(response.status).toBe(404);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });

  it('answers 404 for a device that does not exist', async () => {
    state.device = null;

    const response = await POST(revokeRequest(), { params });

    expect(response.status).toBe(404);
    expect(state.recorded).toHaveLength(0);
  });

  it('treats a second revoke as a no-op and does not write a second audit entry', async () => {
    state.device = deviceDoc({ is_revoked: true });

    const response = await POST(revokeRequest(), { params });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.alreadyRevoked).toBe(true);
    expect(state.saved).toHaveLength(0);
    expect(state.recorded).toHaveLength(0);
  });
});
