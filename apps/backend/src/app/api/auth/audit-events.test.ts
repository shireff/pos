/**
 * Phase 20 — authentication events are audited (docs/Security.md §5).
 *
 * Every authentication outcome must leave a record: login, failed login,
 * offline PIN login, PIN set/change and logout. The credential itself is never
 * recorded, only that the event happened and by whom.
 *
 * These tests drive the real route handlers and assert what each one asks the
 * audit writer to record; lib/audit-log.test.ts proves the writer turns that into
 * a row with the actor from the verified identity.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  recorded: [] as { kind: string; identity?: unknown; input: Record<string, unknown> }[],
  loginResult: null as unknown,
  loginError: null as Error | null,
  pinResult: null as unknown,
  pinError: null as Error | null,
}));

vi.mock('../../../lib/audit-log', () => ({
  recordAuditEntry: async (_request: unknown, input: Record<string, unknown>) => {
    state.recorded.push({ kind: 'request', input });
    return undefined;
  },
  recordAuditEntryFor: async (identity: unknown, input: Record<string, unknown>) => {
    state.recorded.push({ kind: 'identity', identity, input });
    return undefined;
  },
}));

vi.mock('@packages/application-identity', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@packages/application-identity');
  class AuthenticateUser {
    public async execute(): Promise<unknown> {
      if (state.loginError) throw state.loginError;
      return state.loginResult;
    }
  }
  class OfflinePinLogin {
    public async execute(): Promise<unknown> {
      if (state.pinError) throw state.pinError;
      return state.pinResult;
    }
  }
  class SetOfflinePin {
    public async execute(): Promise<void> {}
  }
  return { ...actual, AuthenticateUser, OfflinePinLogin, SetOfflinePin };
});

vi.mock('../../../lib/cloud-db', () => {
  const collection = () => ({
    // The one lookup the sign-in path makes before it touches a credential: the
    // tenant the request's link names.
    findOne: async (filter?: Record<string, unknown>) =>
      filter && typeof filter.slug === 'string'
        ? { _id: 'company-1', slug: filter.slug, name: 'Company 1' }
        : null,
    find: () => ({ toArray: async () => [], sort: () => ({ toArray: async () => [] }) }),
    insertOne: async () => ({ acknowledged: true }),
    updateOne: async () => ({ acknowledged: true }),
  });
  return { getMongoDb: async () => ({ collection, command: async () => ({ ok: 1 }) }) };
});

import { POST as login } from './login/route';
import { POST as logout } from './logout/route';
import { POST as pinLogin, PUT as pinSet } from './pin/route';
import { authHeaders } from '../../../test-support/auth-token';

function post(path: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      // Every sign-in arrives on the client's own link.
      'x-tenant-slug': 'test-tenant',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const USER = {
  id: 'user-9',
  companyId: 'company-1',
  name: 'Owner',
  email: 'owner@example.test',
};
const DEVICE = { id: 'device-9', deviceFingerprint: 'fp-9', deviceType: 'desktop' };

describe('authentication events are audited', () => {
  beforeEach(() => {
    state.recorded.length = 0;
    state.loginError = null;
    state.pinError = null;
    state.loginResult = { user: USER, device: DEVICE, accessToken: 'a', refreshToken: 'r' };
    state.pinResult = {
      user: USER,
      device: DEVICE,
      accessToken: 'a',
      refreshToken: 'r',
      isOffline: true,
    };
  });

  it('records user.login for a successful login, without the credential', async () => {
    const response = await login(
      post('/api/auth/login', {
        email: 'owner@example.test',
        password: 'correct-horse-battery',
        companyId: 'company-1',
        deviceFingerprint: 'fp-9',
        deviceType: 'desktop',
      }),
    );

    expect(response.status).toBe(200);
    const entry = state.recorded.find((r) => r.input.actionCode === 'user.login');
    expect(entry).toBeDefined();
    expect(entry?.identity).toMatchObject({ companyId: 'company-1', actorUserId: 'user-9' });
    expect(JSON.stringify(entry?.input)).not.toContain('correct-horse-battery');
  });

  it('records user.login_failed for a rejected login, with no credential and no invented user', async () => {
    state.loginError = new Error('Invalid credentials');

    const response = await login(
      post('/api/auth/login', {
        email: 'someone@example.test',
        password: 'wrong-password',
        companyId: 'company-1',
        deviceFingerprint: 'fp-9',
        deviceType: 'desktop',
      }),
    );

    expect(response.status).toBe(401);
    const entry = state.recorded.find((r) => r.input.actionCode === 'user.login_failed');
    expect(entry?.identity).toMatchObject({ actorUserId: 'unknown-user' });
    expect(JSON.stringify(entry?.input)).not.toContain('wrong-password');
  });

  it('records user.login with authMethod offline_pin for an offline PIN login', async () => {
    const response = await pinLogin(
      post('/api/auth/pin', {
        userId: 'user-9',
        companyId: 'company-1',
        pin: '1234',
        deviceFingerprint: 'fp-9',
        deviceType: 'desktop',
      }),
    );

    expect(response.status).toBe(200);
    const entry = state.recorded.find((r) => r.input.actionCode === 'user.login');
    expect(entry?.identity).toMatchObject({ actorUserId: 'user-9' });
    expect(entry?.input.after).toMatchObject({ authMethod: 'offline_pin' });
    expect(JSON.stringify(entry?.input)).not.toContain('1234');
  });

  it('records user.pin_changed when a PIN is set, without the PIN', async () => {
    const response = await pinSet(
      new NextRequest('http://localhost/api/auth/pin', {
        method: 'PUT',
        headers: authHeaders(['user.update'], { 'x-tenant-slug': 'test-tenant' }),
        body: JSON.stringify({ pin: '9876' }),
      }),
    );

    expect(response.status).toBe(200);
    const entry = state.recorded.find((r) => r.input.actionCode === 'user.pin_changed');
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry?.input)).not.toContain('9876');
  });

  it('records user.logout for an authenticated logout', async () => {
    const response = await logout(
      post('/api/auth/logout', { refreshToken: 'refresh-token' }, authHeaders(['user.logout'])),
    );

    expect(response.status).toBe(200);
    expect(state.recorded.some((r) => r.input.actionCode === 'user.logout')).toBe(true);
  });
});
