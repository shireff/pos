/**
 * Phase 20 — the refresh path is real, and it ends a revoked device's session
 * (docs/Security.md §5, §6.1).
 *
 * This route used to accept one hardcoded string and mint an unsigned token, so
 * it proved nothing about sessions. It now reads the stored session record, checks
 * the device the session was opened on, and rotates the token.
 *
 * The pairing that matters: revoking one device stops that device's refresh and
 * leaves every other device's session working.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';

const state = vi.hoisted(() => ({ docs: {} as Record<string, Record<string, unknown>[]> }));

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (expected !== null && typeof expected === 'object' && '$ne' in (expected as object)) {
      return actual !== (expected as { $ne: unknown }).$ne;
    }
    return actual === expected;
  });
}

function applyUpdate(
  doc: Record<string, unknown>,
  update: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...doc, ...((update.$set as Record<string, unknown>) ?? {}) };
  for (const [key, value] of Object.entries((update.$setOnInsert as Record<string, unknown>) ?? {})) {
    if (next[key] === undefined) next[key] = value;
  }
  return next;
}

vi.mock('../../../../lib/cloud-db', () => ({
  getMongoDb: async () => ({
    collection: (name: string) => {
      const rows = () => (state.docs[name] ??= []);
      return {
        findOne: async (filter: Record<string, unknown>) =>
          rows().find((doc) => matches(doc, filter)) ?? null,
        find: (filter: Record<string, unknown>) => ({
          toArray: async () => rows().filter((doc) => matches(doc, filter)),
        }),
        updateOne: async (
          filter: Record<string, unknown>,
          update: Record<string, unknown>,
          options?: { upsert?: boolean },
        ) => {
          const existing = rows().find((doc) => matches(doc, filter));
          if (existing) {
            Object.assign(existing, applyUpdate(existing, update));
            return { acknowledged: true, modifiedCount: 1 };
          }
          if (options?.upsert) {
            rows().push(applyUpdate({ ...filter }, update));
            return { acknowledged: true, modifiedCount: 0, upsertedCount: 1 };
          }
          return { acknowledged: true, modifiedCount: 0 };
        },
        updateMany: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
          const hits = rows().filter((doc) => matches(doc, filter));
          hits.forEach((doc) => Object.assign(doc, applyUpdate(doc, update)));
          return { acknowledged: true, modifiedCount: hits.length };
        },
      };
    },
  }),
}));

import { POST } from './route';
import { verifyTenantAccessToken } from '../../../../lib/token';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function seedDevice(id: string, isRevoked: boolean): void {
  (state.docs.devices ??= []).push({
    _id: id,
    company_id: 'company-1',
    device_type: 'android',
    device_fingerprint: `fp-${id}`,
    registered_at: new Date('2026-01-01T00:00:00.000Z'),
    last_seen_at: new Date('2026-01-01T00:00:00.000Z'),
    is_revoked: isRevoked,
  });
}

function seedSession(token: string, deviceId: string | null): void {
  (state.docs.refresh_tokens ??= []).push({
    _id: hash(token),
    token_hash: hash(token),
    user_id: 'user-1',
    company_id: 'company-1',
    tenant_slug: 'test-tenant',
    branch_roles: ['sales.view', 'sales.refund.approve'],
    device_id: deviceId,
    issued_at: new Date('2026-01-01T00:00:00.000Z'),
    revoked_at: null,
  });
}

function refreshRequest(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/auth/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function sessionRow(token: string): Record<string, unknown> | undefined {
  return (state.docs.refresh_tokens ?? []).find((doc) => doc.token_hash === hash(token));
}

describe('POST /api/auth/refresh', () => {
  beforeEach(() => {
    state.docs = {};
    seedDevice('device-live', false);
    seedDevice('device-stolen', true);
  });

  it('rotates a live session and issues a verifiable access token with its permissions', async () => {
    seedSession('token-live', 'device-live');

    const response = await POST(refreshRequest({ refreshToken: 'token-live' }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.accessToken).toBeTruthy();
    expect(body.data.refreshToken).toBeTruthy();
    expect(body.data.refreshToken).not.toBe('token-live');

    const payload = verifyTenantAccessToken(body.data.accessToken);
    expect(payload).toMatchObject({ userId: 'user-1', companyId: 'company-1' });
    expect(payload?.branchRoles).toEqual(['sales.view', 'sales.refund.approve']);

    // The presented token is spent and the new one is stored against the same device.
    expect(sessionRow('token-live')?.revoked_at).not.toBeNull();
    expect(sessionRow(body.data.refreshToken)).toMatchObject({
      device_id: 'device-live',
      revoked_at: null,
    });
  });

  it('refuses to refresh a revoked device, and says why', async () => {
    seedSession('token-stolen', 'device-stolen');

    const response = await POST(
      refreshRequest({ refreshToken: 'token-stolen' }, { 'accept-language': 'en' }),
    );
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('DEVICE_REVOKED');
    expect(body.error.message).toMatch(/revoked/i);
    expect(body.data?.accessToken).toBeUndefined();
    // The session is ended, not merely refused, so the token cannot be retried.
    expect(sessionRow('token-stolen')?.revoked_at).not.toBeNull();
  });

  it('leaves an unrelated device refreshing while another device is revoked', async () => {
    seedSession('token-stolen', 'device-stolen');
    seedSession('token-live', 'device-live');

    const stolen = await POST(refreshRequest({ refreshToken: 'token-stolen' }));
    const live = await POST(refreshRequest({ refreshToken: 'token-live' }));

    expect(stolen.status).toBe(401);
    expect(live.status).toBe(200);
  });

  it('refuses a token it never issued', async () => {
    const response = await POST(refreshRequest({ refreshToken: 'never-issued' }));

    expect(response.status).toBe(401);
    expect(sessionRow('never-issued')).toBeUndefined();
  });

  it('refuses a replayed token after it has been rotated', async () => {
    seedSession('token-live', 'device-live');

    const first = await POST(refreshRequest({ refreshToken: 'token-live' }));
    expect(first.status).toBe(200);

    const second = await POST(refreshRequest({ refreshToken: 'token-live' }));
    expect(second.status).toBe(401);
  });

  it('refuses a session whose device row is gone', async () => {
    seedSession('token-orphan', 'device-deleted');

    const response = await POST(refreshRequest({ refreshToken: 'token-orphan' }));

    expect(response.status).toBe(401);
  });

  it('requires a refreshToken', async () => {
    const response = await POST(refreshRequest({}));

    expect(response.status).toBe(400);
  });
});
