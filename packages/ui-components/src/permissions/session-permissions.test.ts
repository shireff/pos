import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  canOpenReports,
  canWithCodes,
  readSessionPermissions,
  resetSessionPermissions,
  sessionIdentity,
  type SessionPermissions,
} from './session-permissions';
import { client, configureApiClient } from '../platform/api-client';
import { setSessionToken } from '../platform/session-token';

/**
 * A permission list belongs to the person it was read for.
 *
 * The bug this locks down: the list was cached for the whole app run, so a
 * cashier could sign out and an owner sign in on the same till and inherit the
 * cashier's rights until the window was reloaded. These tests ask the API as two
 * different people and check that the second read is not the first answer.
 */
function answerPermissionsByToken(): { calls: string[] } {
  const calls: string[] = [];
  client.defaults.adapter = async (config) => {
    const headers = config.headers as unknown as Record<string, string>;
    const token = (headers.Authorization ?? '').replace('Bearer ', '');
    calls.push(token);
    const branchRoles =
      token === 'owner-token'
        ? ['*']
        : token === 'cashier-token'
          ? ['sales.create', 'sales.tender.cash']
          : [];
    return {
      data: { success: true, data: { userId: 'user', companyId: 'company', branchRoles } },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };
  return { calls };
}

describe('session permissions', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: '' });
    resetSessionPermissions();
  });

  afterEach(() => {
    resetSessionPermissions();
  });

  it('allows a code the session actually carries', () => {
    expect(canWithCodes('ready', ['sales.create', 'sales.tender.cash'], 'sales.tender.cash')).toBe(true);
  });

  it('refuses a code the session does not carry', () => {
    expect(canWithCodes('ready', ['sales.create'], 'sales.refund.approve')).toBe(false);
  });

  it('refuses everything while the list is still loading', () => {
    expect(canWithCodes('loading', [], 'sales.create')).toBe(false);
    expect(canWithCodes('loading', ['sales.create'], 'sales.create')).toBe(false);
  });

  it('refuses everything when the list could not be read', () => {
    expect(canWithCodes('failed', [], 'sales.create')).toBe(false);
    expect(canWithCodes('failed', ['sales.create'], 'sales.create')).toBe(false);
  });

  it('refuses a code that is only a prefix or a superstring of a held one', () => {
    const codes = ['sales.tender.cash'];
    expect(canWithCodes('ready', codes, 'sales.tender')).toBe(false);
    expect(canWithCodes('ready', codes, 'sales.tender.cash_extra')).toBe(false);
    expect(canWithCodes('ready', codes, '')).toBe(false);
  });

  it('honours the wildcard the server honours, so an Owner is not left with an empty register', () => {
    // rbac.ts hands an Owner the single code '*', and every API guard treats it
    // as any code. The screen has to agree, or the Owner sees no buttons.
    expect(canWithCodes('ready', ['*'], 'sales.refund.approve')).toBe(true);
    expect(canWithCodes('loading', ['*'], 'sales.refund.approve')).toBe(false);
    expect(canWithCodes('failed', ['*'], 'sales.refund.approve')).toBe(false);
  });
});

describe('the permission list belongs to one session', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: '' });
    resetSessionPermissions();
    setSessionToken(null);
  });

  afterEach(() => {
    resetSessionPermissions();
    setSessionToken(null);
  });

  it('names a session by its person, and ends when the token does', () => {
    expect(sessionIdentity('token-abc', 'user-1')).toBe('user:user-1');
    expect(sessionIdentity('token-abc', null)).toBe('token:token-abc');
    expect(sessionIdentity(null, 'user-1')).toBeNull();
    expect(sessionIdentity('   ', 'user-1')).toBeNull();
  });

  it('does not hand the first person\'s list to the second', async () => {
    const { calls } = answerPermissionsByToken();

    setSessionToken('cashier-token');
    const cashier = await readSessionPermissions('user:cashier');
    setSessionToken('owner-token');
    const owner = await readSessionPermissions('user:owner');

    expect(cashier.codes).toEqual(['sales.create', 'sales.tender.cash']);
    expect(owner.codes).toEqual(['*']);
    // Two people, two reads: the second was not served from the first's cache.
    expect(calls).toHaveLength(2);
  });

  it('never returns an answer that was read for somebody else', async () => {
    answerPermissionsByToken();

    setSessionToken('cashier-token');
    await readSessionPermissions('user:cashier');
    setSessionToken('owner-token');
    const owner = await readSessionPermissions('user:owner');

    expect(owner.identity).toBe('user:owner');
    expect(canWithCodes(owner.status, owner.codes, 'sales.refund.approve')).toBe(true);
  });

  it('forgets everything on sign-out, so the next person starts from nothing', async () => {
    const { calls } = answerPermissionsByToken();

    setSessionToken('cashier-token');
    await readSessionPermissions('user:cashier');
    resetSessionPermissions();
    await readSessionPermissions('user:cashier');

    // A fresh read after a sign-out, not the entry from before it.
    expect(calls).toHaveLength(2);
  });

  it('shares one read between screens of the same session', async () => {
    const { calls } = answerPermissionsByToken();

    setSessionToken('cashier-token');
    await Promise.all([
      readSessionPermissions('user:cashier'),
      readSessionPermissions('user:cashier'),
    ]);

    expect(calls).toHaveLength(1);
  });

  it('treats a body without a list as no permissions rather than all of them', async () => {
    client.defaults.adapter = async (config) => ({
      data: { success: true, data: { userId: 'user' } },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });

    setSessionToken('cashier-token');
    const read = await readSessionPermissions('user:cashier');

    expect(read.status).toBe('failed');
    expect(read.codes).toEqual([]);
  });

  it('treats a refused request as no permissions', async () => {
    client.defaults.adapter = async () => {
      throw new Error('401');
    };

    setSessionToken('cashier-token');
    const read = await readSessionPermissions('user:cashier');

    expect(read.status).toBe('failed');
    expect(canWithCodes(read.status, read.codes, 'sales.create')).toBe(false);
  });
});

describe('who may open reports', () => {
  const permissions = (status: SessionPermissions['status'], codes: string[]): SessionPermissions => ({
    status,
    codes,
    can: (code: string) => canWithCodes(status, codes, code),
  });

  it('opens for any report code, because the routes are guarded per report', () => {
    expect(canOpenReports(permissions('ready', ['reports.view.sales']))).toBe(true);
    expect(canOpenReports(permissions('ready', ['reports.all_branches']))).toBe(true);
    expect(canOpenReports(permissions('ready', ['*']))).toBe(true);
  });

  it('stays shut for a person with no report code, and while the list is loading', () => {
    expect(canOpenReports(permissions('ready', ['sales.create']))).toBe(false);
    expect(canOpenReports(permissions('loading', ['reports.view.sales']))).toBe(false);
    expect(canOpenReports(permissions('failed', []))).toBe(false);
  });
});
