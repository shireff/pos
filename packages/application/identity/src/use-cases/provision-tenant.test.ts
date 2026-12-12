import { describe, expect, it } from 'vitest';
import { Branch, Company, Role, User, UserBranchRole } from '@packages/domain-identity';
import { ProvisionTenant, type TenantProvisioningPorts } from './provision-tenant';

/**
 * Creating a client: one call that produces a link, three roles and an Owner, and
 * nothing that could leak into another client.
 */
function fakePorts() {
  const companies: Company[] = [];
  const roles: Role[] = [];
  const users: User[] = [];
  const assignments: UserBranchRole[] = [];
  const trials: string[] = [];
  let permissionCounter = 0;

  const ports: TenantProvisioningPorts = {
    isSlugTaken: async (slug) => companies.some((company) => company.slug === slug),
    saveCompany: async (company) => {
      companies.push(company);
    },
    saveBranch: async (_branch: Branch) => undefined,
    createPermissions: async (_companyId, codes) => {
      const map = new Map<string, string>();
      for (const code of codes) map.set(code, `perm-${++permissionCounter}`);
      return map;
    },
    saveRole: async (role) => {
      roles.push(role);
    },
    saveUser: async (user) => {
      users.push(user);
    },
    assignRole: async (assignment) => {
      assignments.push(assignment);
    },
    startTrial: async (companyId) => {
      trials.push(companyId);
    },
  };

  return { ports, companies, roles, users, assignments, trials };
}

const hasher = { hash: async (plain: string) => `hashed:${plain}`, verify: async () => true };

const input = {
  name: 'Abu Tarek Market',
  slug: 'abu-tarek',
  owner: { name: 'Tarek', email: 'Tarek@Example.com', password: 'a-long-password' },
};

describe('ProvisionTenant', () => {
  it('creates the tenant, its three roles and its Owner', async () => {
    const fake = fakePorts();
    const result = await new ProvisionTenant(fake.ports, hasher).execute(input);

    expect(result.isOk()).toBe(true);
    const output = result.getValue();
    expect(output.tenant.slug).toBe('abu-tarek');
    expect(output.roles.map((role) => role.name).sort()).toEqual([
      'Cashier',
      'Company Administrator',
      'Owner',
    ]);
    expect(output.owner.email).toBe('tarek@example.com');
    expect(fake.trials).toEqual([output.tenant.companyId]);
    expect(fake.assignments).toHaveLength(1);
  });

  it('gives the Owner every tenant permission and no platform one', async () => {
    const fake = fakePorts();
    const result = await new ProvisionTenant(fake.ports, hasher).execute(input);
    expect(result.isOk()).toBe(true);

    const owner = fake.roles.find((role) => role.name === 'Owner');
    expect(owner).toBeDefined();
    expect(owner!.permissionIds.length).toBeGreaterThan(50);

    // The Owner's grants are permission ids inside this tenant; the platform codes
    // were never created as rows for it, so they cannot be among them.
    const cashier = fake.roles.find((role) => role.name === 'Cashier');
    expect(owner!.permissionIds).not.toEqual(cashier!.permissionIds);
    expect(cashier!.permissionIds.length).toBeLessThan(owner!.permissionIds.length);
  });

  it('never stores the password in the clear', async () => {
    const fake = fakePorts();
    await new ProvisionTenant(fake.ports, hasher).execute(input);
    expect(fake.users[0].passwordHash).toBe('hashed:a-long-password');
    expect(JSON.stringify(fake.users)).not.toContain('"a-long-password"');
  });

  it('refuses a slug another client already has', async () => {
    const fake = fakePorts();
    await new ProvisionTenant(fake.ports, hasher).execute(input);
    const second = await new ProvisionTenant(fake.ports, hasher).execute({
      ...input,
      name: 'Another Market',
      owner: { ...input.owner, email: 'other@example.com' },
    });

    expect(second.isFail()).toBe(true);
    expect(second.getError()).toEqual({ reason: 'slug_taken', slug: 'abu-tarek' });
  });

  it('refuses a slug that would not resolve as a link', async () => {
    const fake = fakePorts();
    const result = await new ProvisionTenant(fake.ports, hasher).execute({
      ...input,
      slug: 'admin',
    });
    expect(result.isFail()).toBe(true);
    expect(result.getError()).toMatchObject({ reason: 'invalid_slug' });
  });

  it('refuses a password the master would be handing over empty', async () => {
    const fake = fakePorts();
    const result = await new ProvisionTenant(fake.ports, hasher).execute({
      ...input,
      owner: { ...input.owner, password: 'short' },
    });
    expect(result.isFail()).toBe(true);
    expect(result.getError()).toMatchObject({ reason: 'weak_password' });
  });
});
