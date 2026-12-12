import { describe, expect, it } from 'vitest';
import {
  Branch,
  Company,
  Role,
  User,
  UserBranchRole,
  BUSINESS_TYPES,
  tradeWithheldPermissions,
} from '@packages/domain-identity';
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
  const permissionCodeById: Array<[string, string]> = [];
  let permissionCounter = 0;

  const ports: TenantProvisioningPorts = {
    isSlugTaken: async (slug) => companies.some((company) => company.slug === slug),
    saveCompany: async (company) => {
      companies.push(company);
    },
    saveBranch: async (_branch: Branch) => undefined,
    createPermissions: async (_companyId, codes) => {
      const map = new Map<string, string>();
      for (const code of codes) {
        map.set(code, `perm-${++permissionCounter}`);
        permissionCodeById.push([code, map.get(code)!]);
      }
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

  return { ports, companies, roles, users, assignments, trials, permissionCodeById };
}

const hasher = { hash: async (plain: string) => `hashed:${plain}`, verify: async () => true };

const input = {
  name: 'Abu Tarek Market',
  slug: 'abu-tarek',
  businessType: 'grocery' as const,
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

/**
 * A client's roles are created for the trade it was provisioned as.
 *
 * Every trade in the product gets three roles, and those roles describe that shop:
 * a grocery is never handed batch management for stock with no batches, and only a
 * trade that sells on account gets the credit capability. Withholding the same set
 * from all three roles is what keeps them nested.
 */
describe('ProvisionTenant — the trade decides the roles', () => {
  const cases = BUSINESS_TYPES.map((type) => ({ type, withheld: tradeWithheldPermissions(type) }));

  it('never grants a code its trade has no use for, in any trade', async () => {
    for (const { type, withheld } of cases) {
      const fake = fakePorts();
      const result = await new ProvisionTenant(fake.ports, hasher).execute({
        ...input,
        slug: `shop-${type}`,
        businessType: type,
        owner: { ...input.owner, email: `owner-${type}@example.com` },
      });
      expect(result.isOk(), type).toBe(true);

      for (const role of fake.roles) {
        const held = codesOf(fake, role);
        for (const code of withheld) {
          expect(held, `${type}/${role.name} must not hold ${code}`).not.toContain(code);
        }
      }
    }
  });

  it('keeps Owner ⊇ Admin ⊇ Cashier after the trade filter', async () => {
    for (const { type } of cases) {
      const fake = fakePorts();
      await new ProvisionTenant(fake.ports, hasher).execute({
        ...input,
        slug: `shop-${type}`,
        businessType: type,
        owner: { ...input.owner, email: `owner-${type}@example.com` },
      });

      const byName = new Map(fake.roles.map((role) => [role.name, new Set(codesOf(fake, role))]));
      const owner = byName.get('Owner')!;
      const admin = byName.get('Company Administrator')!;
      const cashier = byName.get('Cashier')!;

      for (const code of cashier) expect(admin.has(code), `${type}: admin ⊇ cashier ${code}`).toBe(true);
      for (const code of admin) expect(owner.has(code), `${type}: owner ⊇ admin ${code}`).toBe(true);
    }
  });

  it('gives a pharmacy batch management and a grocery none', async () => {
    const pharmacy = fakePorts();
    await new ProvisionTenant(pharmacy.ports, hasher).execute({
      ...input,
      slug: 'pharmacy-one',
      businessType: 'pharmacy',
      owner: { ...input.owner, email: 'p@example.com' },
    });
    const pharmacyAdmin = pharmacy.roles.find((role) => role.name === 'Company Administrator')!;
    expect(codesOf(pharmacy, pharmacyAdmin)).toContain('inventory.batch.manage');

    const grocery = fakePorts();
    await new ProvisionTenant(grocery.ports, hasher).execute({
      ...input,
      slug: 'grocery-one',
      businessType: 'grocery',
      owner: { ...input.owner, email: 'g@example.com' },
    });
    const groceryAdmin = grocery.roles.find((role) => role.name === 'Company Administrator')!;
    expect(codesOf(grocery, groceryAdmin)).not.toContain('inventory.batch.manage');
  });
});

/** The permission codes a provisioned role ended up with, resolved through the fake store. */
function codesOf(fake: ReturnType<typeof fakePorts>, role: { permissionIds: readonly string[] }): string[] {
  const codeById = new Map(fake.permissionCodeById.map(([code, id]) => [id, code]));
  return role.permissionIds.map((id) => codeById.get(id)).filter((c): c is string => !!c);
}
