/**
 * Phase 20 — offline PIN sign-in is real, and its lockout survives a restart
 * (docs/Security.md §2.2, State_Machines.md §7, Error_Catalog.md ACCOUNT_LOCKED).
 *
 * The route used to hold an in-memory user list that was always empty, a hasher
 * that accepted "hashed-<pin>" and an unsigned token issuer, so a cashier with no
 * network could not sign in at all. This test drives the real handler against a
 * fake database and asserts the three things that make the feature safe: the PIN
 * is only ever a hash, the attempt count is written down, and the token verifies.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';

const state = vi.hoisted(() => ({
  docs: {} as Record<string, Record<string, unknown>[]>,
  recorded: [] as { identity?: unknown; input: Record<string, unknown> }[],
}));

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (expected !== null && typeof expected === 'object') {
      const operator = expected as Record<string, unknown>;
      if ('$ne' in operator) return actual !== operator.$ne;
      if ('$in' in operator) return (operator.$in as unknown[]).includes(actual);
    }
    return actual === expected;
  });
}

vi.mock('../../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, input: Record<string, unknown>) => {
    state.recorded.push({ input });
    return undefined;
  },
  recordAuditEntryFor: async (identity: unknown, input: Record<string, unknown>) => {
    state.recorded.push({ identity, input });
    return undefined;
  },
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
        updateOne: async (
          filter: Record<string, unknown>,
          update: Record<string, unknown>,
          options?: { upsert?: boolean },
        ) => {
          const existing = rows().find((doc) => matches(doc, filter));
          const set = (update.$set as Record<string, unknown>) ?? {};
          const onInsert = (update.$setOnInsert as Record<string, unknown>) ?? {};
          if (existing) {
            Object.assign(existing, set);
            return { acknowledged: true, modifiedCount: 1 };
          }
          if (options?.upsert) {
            rows().push({ ...filter, ...onInsert, ...set });
            return { acknowledged: true, modifiedCount: 0, upsertedCount: 1 };
          }
          return { acknowledged: true, modifiedCount: 0 };
        },
        updateMany: async () => ({ acknowledged: true, modifiedCount: 0 }),
      };
    },
  }),
}));

import { POST, PUT } from './route';
import { ScryptPasswordHasher } from '../../../../lib/password';
import { verifyTenantAccessToken } from '../../../../lib/token';
import { tenantToken } from '../../../../test-support/auth-token';

const hasher = new ScryptPasswordHasher();

async function seedUser(overrides: Record<string, unknown> = {}): Promise<void> {
  (state.docs.users ??= []).push({
    _id: 'user-1',
    company_id: 'company-1',
    name: 'Cashier',
    phone: '0100',
    email: 'cashier@example.test',
    password_hash: await hasher.hash('password'),
    offline_pin_hash: await hasher.hash('1234'),
    offline_pin_failed_attempts: 0,
    offline_pin_locked_until: null,
    is_active: true,
    default_branch_id: null,
    is_deleted: false,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  });
}

function seedDevice(): void {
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

function seedPermissions(): void {
  state.docs.user_branch_roles = [{ _id: 'ubr-1', user_id: 'user-1', branch_id: 'branch-1', role_id: 'role-1' }];
  state.docs.roles = [{ _id: 'role-1', company_id: 'company-1', permission_ids: ['perm-1', 'perm-2'] }];
  state.docs.permissions = [
    { _id: 'perm-1', company_id: 'company-1', code: 'sales.create' },
    { _id: 'perm-2', company_id: 'company-1', code: 'sales.refund.approve' },
  ];
}

function pinRequest(pin: string): NextRequest {
  return new NextRequest('http://localhost/api/auth/pin', {
    method: 'POST',
    // The device is licensed for one tenant and names it on every request.
    headers: { 'content-type': 'application/json', 'x-tenant-slug': 'test-tenant' },
    body: JSON.stringify({
      userId: 'user-1',
      companyId: 'company-1',
      pin,
      deviceFingerprint: 'fp-1',
      deviceType: 'android',
    }),
  });
}

const storedUser = () => (state.docs.users ?? [])[0];

/** A PUT request signed as the seeded user, since the PIN belongs to that user. */
function putRequest(body: unknown, permissions: string[] = ['user.update']): NextRequest {
  return new NextRequest('http://localhost/api/auth/pin', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${tenantToken(permissions, { userId: 'user-1' })}`,
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/auth/pin', () => {
  beforeEach(async () => {
    state.docs = {};
    state.recorded.length = 0;
    await seedUser();
    seedDevice();
    seedPermissions();
  });

  it('signs in with a signed token, the resolved permissions and a device-bound session', async () => {
    const response = await POST(pinRequest('1234'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.isOffline).toBe(true);

    // A real signed token, verifiable the same way any other request's is.
    const payload = verifyTenantAccessToken(body.data.accessToken);
    expect(payload).toMatchObject({ userId: 'user-1', companyId: 'company-1' });
    expect(payload?.branchRoles).toEqual(['sales.create', 'sales.refund.approve']);

    // The offline session is a session: it can be refreshed, and revoked.
    const session = (state.docs.refresh_tokens ?? []).find(
      (doc) => doc.token_hash === createHash('sha256').update(body.data.refreshToken).digest('hex'),
    );
    expect(session).toMatchObject({ device_id: 'device-1', user_id: 'user-1', revoked_at: null });

    const entry = state.recorded.find((r) => r.input.actionCode === 'user.login');
    expect(entry?.input.after).toMatchObject({ authMethod: 'offline_pin' });
    expect(JSON.stringify(state.recorded)).not.toContain('1234');
  });

  it('refuses a wrong PIN and writes the attempt to the user record', async () => {
    const response = await POST(pinRequest('9999'));

    expect(response.status).toBe(401);
    expect(storedUser().offline_pin_failed_attempts).toBe(1);
    expect(state.recorded.some((r) => r.input.actionCode === 'user.login_failed')).toBe(true);
    expect(JSON.stringify(state.recorded)).not.toContain('9999');
  });

  it('locks the account on the threshold attempt, then refuses even the correct PIN', async () => {
    for (let attempt = 1; attempt < 5; attempt += 1) {
      const wrong = await POST(pinRequest('9999'));
      expect(wrong.status).toBe(401);
    }

    const locking = await POST(pinRequest('9999'));
    expect(locking.status).toBe(423);
    expect((await locking.json()).error.code).toBe('ACCOUNT_LOCKED');
    expect(storedUser().offline_pin_locked_until).toBeInstanceOf(Date);

    // The lock is on the record, so it holds for a fresh request with the right PIN.
    const correct = await POST(pinRequest('1234'));
    expect(correct.status).toBe(423);
    expect((await correct.json()).error.code).toBe('ACCOUNT_LOCKED');
  });

  it('tells the client when the user has no PIN set', async () => {
    state.docs.users = [];
    await seedUser({ offline_pin_hash: null });

    const response = await POST(pinRequest('1234'));

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('OFFLINE_PIN_NOT_SET');
  });

  it('refuses a device that was never registered', async () => {
    state.docs.devices = [];

    const response = await POST(pinRequest('1234'));

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DEVICE_NOT_REGISTERED');
  });
});

describe('PUT /api/auth/pin', () => {
  beforeEach(async () => {
    state.docs = {};
    state.recorded.length = 0;
    await seedUser();
    seedDevice();
  });

  it('stores a hash of the PIN, never the PIN, and clears a lockout', async () => {
    state.docs.users = [];
    await seedUser({
      offline_pin_failed_attempts: 3,
      offline_pin_locked_until: new Date(Date.now() + 600_000),
    });

    const response = await PUT(putRequest({ pin: '9876' }));

    expect(response.status).toBe(200);
    const stored = storedUser();
    expect(stored.offline_pin_hash).not.toBe('9876');
    expect(await hasher.verify('9876', String(stored.offline_pin_hash))).toBe(true);
    expect(stored.offline_pin_locked_until).toBeNull();
    expect(stored.offline_pin_failed_attempts).toBe(0);
    expect(JSON.stringify(state.recorded)).not.toContain('9876');
  });

  it('requires an authenticated caller', async () => {
    const response = await PUT(
      new NextRequest('http://localhost/api/auth/pin', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: '9876' }),
      }),
    );

    expect(response.status).toBe(401);
  });

  it('rejects a PIN that is not 4 to 8 digits', async () => {
    const response = await PUT(putRequest({ pin: '12' }));

    expect(response.status).toBe(400);
  });
});
