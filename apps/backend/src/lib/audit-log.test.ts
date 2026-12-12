/**
 * Phase 20 — the tenant audit trail must be written with a true actor.
 *
 * Security.md §5: every state-changing command writes an audit entry capturing
 * the acting user, device, timestamp and before/after snapshots. The writer took
 * no identity from its caller on purpose: an immutable log with a false actor is
 * worse than an empty one, which is why the price-change routes used to pass
 * approvedByUserId 'system' and are not audited until that was fixed.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }));

function fakeDb() {
  const collection = (name: string) => ({
    insertOne: async (row: Record<string, unknown>) => {
      if (name === 'audit_entries') state.inserted.push(row);
      return { acknowledged: true };
    },
    findOne: async () => null,
    find: () => ({ toArray: async () => [], sort: () => ({ toArray: async () => [] }) }),
    updateOne: async () => ({ acknowledged: true }),
  });
  return { collection };
}

vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));

import { recordAuditEntry } from './audit-log';
import { tenantToken } from '../test-support/auth-token';

function requestWith(permissions: string[], deviceId?: string, userId?: string): NextRequest {
  const headers: Record<string, string> = {
    authorization: `Bearer ${tenantToken(permissions, { userId })}`,
  };
  if (deviceId) headers['x-device-id'] = deviceId;
  return new NextRequest('http://localhost/api/v1/price-changes/pc-1/approve', {
    method: 'POST',
    headers,
  });
}

describe('recordAuditEntry', () => {
  it('records the acting user and company from the token, plus the device', async () => {
    state.inserted.length = 0;

    await recordAuditEntry(requestWith(['pricing.change.approve'], 'device-7', 'user-42'), {
      actionCode: 'product.price_changed',
      entityType: 'price_change',
      entityId: 'pc-1',
      before: { status: 'pending' },
      after: { status: 'approved' },
    });

    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({
      actor_user_id: 'user-42',
      company_id: 'company-1',
      action_code: 'product.price_changed',
      entity_type: 'price_change',
      entity_id: 'pc-1',
      device_id: 'device-7',
    });
    expect(state.inserted[0].occurred_at).toBeInstanceOf(Date);
    expect(String(state.inserted[0].before_json)).toContain('pending');
    expect(String(state.inserted[0].after_json)).toContain('approved');
  });

  it('records an explicit unknown device rather than inventing an id', async () => {
    state.inserted.length = 0;

    await recordAuditEntry(requestWith(['pricing.change.approve']), {
      actionCode: 'product.price_changed',
      entityType: 'price_change',
      entityId: 'pc-2',
    });

    expect(state.inserted[0].device_id).toBe('unknown-device');
  });

  it('refuses to record anything for an unauthenticated caller', async () => {
    state.inserted.length = 0;

    await expect(
      recordAuditEntry(new NextRequest('http://localhost/api/v1/price-changes', { method: 'POST' }), {
        actionCode: 'product.price_changed',
        entityType: 'price_change',
        entityId: 'pc-3',
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(state.inserted).toHaveLength(0);
  });
});
