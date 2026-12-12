/**
 * Phase 20 — a tenant-side subscription change is audited (docs/Security.md §5:
 * "subscription/license/trial changes").
 *
 * The only tenant-side subscription write in the API is the trial subscription
 * record created on first read; the plan and trial mutations are Platform Admin
 * operations and are audited on that side.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ recorded: [] as Record<string, unknown>[] }));

vi.mock('../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
  recordAuditEntryFor: async (_identity: unknown, input: Record<string, unknown>) => {
    state.recorded.push(input);
    return undefined;
  },
}));

vi.mock('../../../lib/cloud-db', () => ({
  getMongoDb: async () => ({
    collection: () => ({
      findOne: async () => null,
      insertOne: async () => ({ acknowledged: true }),
      updateOne: async () => ({ acknowledged: true }),
    }),
  }),
}));

vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => ({
    collection: () => ({
      findOne: async () => null,
      insertOne: async () => ({ acknowledged: true }),
      find: () => ({ toArray: async () => [], sort: () => ({ toArray: async () => [] }) }),
      updateOne: async () => ({ acknowledged: true }),
    }),
  }),
  MongoConnection: class {},
}));

import { GET } from './route';
import { authHeaders } from '../../../test-support/auth-token';

describe('subscription changes are audited', () => {
  beforeEach(() => {
    state.recorded.length = 0;
  });

  it('records subscription.changed when the trial subscription is created', async () => {
    const request = new NextRequest('http://localhost/api/subscription', {
      headers: authHeaders(['subscription.view']),
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    const entry = state.recorded.find((r) => r.actionCode === 'subscription.changed');
    expect(entry).toBeDefined();
    expect(entry?.after).toMatchObject({ status: 'trialing' });
  });
});
