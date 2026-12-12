/**
 * Phase 20 — logout actually ends the stored session (docs/Security.md §5).
 *
 * The route used to add a hardcoded string to a module-level Set, which no other
 * code read. It now revokes the stored record by hash, so the token cannot be
 * refreshed afterwards.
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

vi.mock('../../../../lib/audit-log', () => ({
  recordAuditEntry: async () => undefined,
  recordAuditEntryFor: async () => undefined,
}));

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
        updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
          const existing = rows().find((doc) => matches(doc, filter));
          if (existing) Object.assign(existing, update.$set as Record<string, unknown>);
          return { acknowledged: true, modifiedCount: existing ? 1 : 0 };
        },
        updateMany: async () => ({ acknowledged: true, modifiedCount: 0 }),
      };
    },
  }),
}));

import { POST as logout } from './route';
import { POST as refresh } from '../refresh/route';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function seedSession(token: string): void {
  (state.docs.refresh_tokens ??= []).push({
    _id: hash(token),
    token_hash: hash(token),
    user_id: 'user-1',
    company_id: 'company-1',
    branch_roles: ['sales.view'],
    device_id: 'device-1',
    issued_at: new Date('2026-01-01T00:00:00.000Z'),
    revoked_at: null,
  });
  (state.docs.devices ??= []).push({
    _id: 'device-1',
    company_id: 'company-1',
    device_type: 'android',
    device_fingerprint: 'fp-1',
    registered_at: new Date('2026-01-01T00:00:00.000Z'),
    last_seen_at: new Date('2026-01-01T00:00:00.000Z'),
    is_revoked: false,
  });
}

function post(path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/auth/logout', () => {
  beforeEach(() => {
    state.docs = {};
  });

  it('revokes the stored session so the token can no longer be refreshed', async () => {
    seedSession('token-live');

    const response = await logout(post('/api/auth/logout', { refreshToken: 'token-live' }));

    expect(response.status).toBe(200);
    const row = (state.docs.refresh_tokens ?? []).find((doc) => doc.token_hash === hash('token-live'));
    expect(row?.revoked_at).not.toBeNull();

    const refreshResponse = await refresh(post('/api/auth/refresh', { refreshToken: 'token-live' }));
    expect(refreshResponse.status).toBe(401);
  });

  it('answers the same for a token that was never issued', async () => {
    const response = await logout(post('/api/auth/logout', { refreshToken: 'never-issued' }));

    // Idempotent and no oracle: signing out twice looks exactly like signing out once.
    expect(response.status).toBe(200);
    expect((await response.json()).data.revoked).toBe(true);
  });

  it('requires a refreshToken', async () => {
    const response = await logout(post('/api/auth/logout', {}));

    expect(response.status).toBe(400);
  });
});
