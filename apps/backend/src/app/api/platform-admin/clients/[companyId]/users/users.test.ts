/**
 * Users managed from the master panel.
 *
 * The rules under test:
 *   - a user is created with an explicit role from the client's own catalogue,
 *     and cannot be created without one;
 *   - a role from another client's catalogue is refused;
 *   - changing the role replaces the assignment, so a demotion demotes;
 *   - each change is recorded against the acting administrator.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PlatformAdminTokenIssuer } from '../../../../../../lib/token';

const state = vi.hoisted(() => ({
  users: [] as Record<string, any>[],
  roles: [] as Record<string, any>[],
  assignments: [] as Record<string, any>[],
  actions: [] as Record<string, any>[],
  admins: [] as Record<string, any>[],
  branches: [] as Record<string, any>[],
}));

function matches(doc: Record<string, any>, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$in' in expected) return (expected.$in as unknown[]).includes(actual);
      if ('$ne' in expected) return actual !== expected.$ne;
    }
    return actual === expected;
  });
}

function fakeDb() {
  const tables: Record<string, Record<string, any>[]> = {
    users: state.users,
    roles: state.roles,
    user_branch_roles: state.assignments,
    platform_admin_actions: state.actions,
    platform_admins: state.admins,
    branches: state.branches,
  };
  return {
    collection: (name: string) => {
      const rows = tables[name] ?? [];
      return {
        find: (query: Record<string, any> = {}) => ({
          toArray: async () => rows.filter((row) => matches(row, query)),
        }),
        findOne: async (query: Record<string, any> = {}) =>
          rows.find((row) => matches(row, query)) ?? null,
        insertOne: async (row: Record<string, any>) => {
          rows.push(row);
          return { acknowledged: true };
        },
        updateOne: async (query: Record<string, any>, update: Record<string, any>) => {
          const row = rows.find((r) => matches(r, query));
          if (row) Object.assign(row, update.$set ?? {});
          return { acknowledged: true, matchedCount: row ? 1 : 0 };
        },
        deleteMany: async (query: Record<string, any>) => {
          const keep = rows.filter((row) => !matches(row, query));
          const removed = rows.length - keep.length;
          rows.length = 0;
          rows.push(...keep);
          return { acknowledged: true, deletedCount: removed };
        },
      };
    },
  };
}

vi.mock('../../../../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));

import { GET as listUsers, POST as createUser } from './route';
import { PATCH as changeRole } from './[userId]/route';

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

function adminRequest(method = 'GET', body?: unknown): NextRequest {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-founder' });
  return new NextRequest('http://localhost/api/platform-admin/clients/company-1/users', {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function seed() {
  state.users.length = 0;
  state.roles.length = 0;
  state.assignments.length = 0;
  state.actions.length = 0;
  state.admins.length = 0;
  state.branches.length = 0;

  state.admins.push({
    _id: 'admin-founder',
    email: 'founder@example.test',
    password_hash: 'scrypt$stub',
    role: 'super_admin',
    mfa_secret: 'JBSWY3DPEHPK3PXP',
    is_active: true,
    created_at: new Date('2026-01-01'),
    updated_at: new Date('2026-01-01'),
  });

  state.branches.push({ _id: 'branch-1', company_id: 'company-1', is_deleted: false });

  state.roles.push(
    { _id: 'role-owner', company_id: 'company-1', name: 'Owner', is_system_role: true, is_deleted: false },
    {
      _id: 'role-admin',
      company_id: 'company-1',
      name: 'Company Administrator',
      is_system_role: true,
      is_deleted: false,
    },
    { _id: 'role-cashier', company_id: 'company-1', name: 'Cashier', is_system_role: true, is_deleted: false },
    // Another client's role: it must not be assignable here.
    { _id: 'role-other', company_id: 'company-2', name: 'Owner', is_system_role: true, is_deleted: false },
  );
}

const NEW_USER = {
  name: 'Mona Adel',
  email: 'mona@nadymarket.test',
  password: 'a-long-enough-password',
  reason: 'client asked for a cashier',
};

describe('creating a user from the master panel', () => {
  it('offers the client’s own role catalogue', async () => {
    seed();
    const response = await listUsers(adminRequest(), COMPANY);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.roles.map((role: { name: string }) => role.name)).toEqual([
      'Owner',
      'Company Administrator',
      'Cashier',
    ]);
  });

  it('creates the user with the role it was given', async () => {
    seed();
    const response = await createUser(
      adminRequest('POST', { ...NEW_USER, roleId: 'role-cashier' }),
      COMPANY,
    );

    expect(response.status).toBe(201);
    const user = (await response.json()).data.user;
    expect(user).toMatchObject({ name: 'Mona Adel', roleIds: ['role-cashier'], roleNames: ['Cashier'] });

    expect(state.assignments).toHaveLength(1);
    expect(state.assignments[0]).toMatchObject({ user_id: user.id, role_id: 'role-cashier' });
    expect(state.actions[0]).toMatchObject({
      admin_id: 'admin-founder',
      target_company_id: 'company-1',
      action: 'user_created',
      reason: 'client asked for a cashier',
    });
  });

  it('refuses a user with no role at all', async () => {
    seed();
    const response = await createUser(adminRequest('POST', NEW_USER), COMPANY);
    expect(response.status).toBe(400);
    expect(state.users).toHaveLength(0);
  });

  it('refuses a role that belongs to another client', async () => {
    seed();
    const response = await createUser(
      adminRequest('POST', { ...NEW_USER, roleId: 'role-other' }),
      COMPANY,
    );
    expect(response.status).toBe(400);
    expect(state.users).toHaveLength(0);
  });
});

describe('changing what a user is', () => {
  it('replaces the assignment so a demotion demotes', async () => {
    seed();
    state.users.push({
      _id: 'user-1',
      company_id: 'company-1',
      name: 'Mona Adel',
      email: 'mona@nadymarket.test',
      phone: '',
      is_active: true,
      is_deleted: false,
    });
    state.assignments.push({
      _id: 'a-1',
      user_id: 'user-1',
      branch_id: 'branch-1',
      role_id: 'role-admin',
    });

    const response = await changeRole(
      adminRequest('PATCH', { roleId: 'role-cashier', reason: 'moved to the till' }),
      { params: Promise.resolve({ companyId: 'company-1', userId: 'user-1' }) },
    );

    expect(response.status).toBe(200);
    expect((await response.json()).data.user).toMatchObject({ roleIds: ['role-cashier'] });

    // One assignment, the new one. The user keeps their account.
    expect(state.assignments).toHaveLength(1);
    expect(state.assignments[0]).toMatchObject({ role_id: 'role-cashier' });
    expect(state.users).toHaveLength(1);

    expect(state.actions[0]).toMatchObject({
      action: 'user_role_changed',
      reason: 'moved to the till',
    });
    expect(String(state.actions[0].before_json)).toContain('Company Administrator');
    expect(String(state.actions[0].after_json)).toContain('Cashier');
  });

  it('requires a reason and refuses an unknown user', async () => {
    seed();

    const noReason = await changeRole(adminRequest('PATCH', { roleId: 'role-cashier' }), {
      params: Promise.resolve({ companyId: 'company-1', userId: 'user-1' }),
    });
    expect(noReason.status).toBe(400);

    const missing = await changeRole(
      adminRequest('PATCH', { roleId: 'role-cashier', reason: 'x' }),
      { params: Promise.resolve({ companyId: 'company-1', userId: 'user-404' }) },
    );
    expect(missing.status).toBe(404);
  });
});
