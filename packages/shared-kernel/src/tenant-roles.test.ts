import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_CODES,
  SYSTEM_ROLE_PERMISSION_MATRIX,
  TENANT_PERMISSION_CODES,
  TENANT_ROLES,
  canAssignRole,
  isPlatformPermission,
  permissionsExceedingRole,
  tenantRolePermissions,
} from './permission-matrix-barrel';

/**
 * The three-role model, stated as invariants rather than as a list to re-read:
 * a Cashier is the till, an Admin does everything a Cashier does and more, an Owner
 * does everything an Admin does, and nobody in the tenant realm reaches the
 * platform realm.
 */
const cashier = tenantRolePermissions(TENANT_ROLES.cashier);
const admin = tenantRolePermissions(TENANT_ROLES.admin);
const owner = tenantRolePermissions(TENANT_ROLES.owner);

describe('three roles', () => {
  it('gives the cashier exactly the till capabilities the product describes', () => {
    for (const code of [
      'sales.create',
      'sales.return.create',
      'catalog.create',
      'catalog.edit',
      'catalog.category.manage',
      'payments.tender.record',
    ]) {
      expect(cashier).toContain(code);
    }
  });

  it('does not let a cashier reach users, roles or the receipt settings', () => {
    for (const code of [
      'users.create',
      'users.reset_password',
      'roles.create_custom',
      'settings.receipt.edit',
      'reports.view.financial',
    ]) {
      expect(cashier).not.toContain(code);
    }
  });

  it('makes Admin a superset of Cashier', () => {
    const adminSet = new Set(admin);
    const missing = cashier.filter((code) => !adminSet.has(code));
    expect(missing).toEqual([]);
  });

  it('makes Owner a superset of Admin', () => {
    const ownerSet = new Set(owner);
    const missing = admin.filter((code) => !ownerSet.has(code));
    expect(missing).toEqual([]);
  });

  it('keeps user management and password resets with the Owner', () => {
    expect(owner).toContain('users.reset_password');
    expect(owner).toContain('settings.receipt.edit');
    expect(admin).not.toContain('users.reset_password');
    expect(admin).not.toContain('settings.receipt.edit');
  });
});

describe('the tenant realm cannot reach the platform realm', () => {
  it('gives no tenant role a platform code', () => {
    for (const role of [cashier, admin, owner]) {
      expect(role.filter(isPlatformPermission)).toEqual([]);
    }
  });

  it('keeps platform codes out of the tenant catalog entirely', () => {
    expect(TENANT_PERMISSION_CODES.filter(isPlatformPermission)).toEqual([]);
    expect(TENANT_PERMISSION_CODES.length).toBeLessThan(ALL_PERMISSION_CODES.length);
  });

  it('refuses to compose a role that includes one, whoever asks', () => {
    expect(permissionsExceedingRole(['platform.accounts.suspend'], TENANT_ROLES.owner)).toEqual([
      'platform.accounts.suspend',
    ]);
  });
});

describe('role assignment ceiling', () => {
  it('lets an Owner assign any of the three', () => {
    expect(canAssignRole(TENANT_ROLES.owner, TENANT_ROLES.owner)).toBe(true);
    expect(canAssignRole(TENANT_ROLES.owner, TENANT_ROLES.admin)).toBe(true);
    expect(canAssignRole(TENANT_ROLES.owner, TENANT_ROLES.cashier)).toBe(true);
  });

  it('stops an Admin from creating an Owner', () => {
    expect(canAssignRole(TENANT_ROLES.admin, TENANT_ROLES.owner)).toBe(false);
    expect(permissionsExceedingRole(tenantRolePermissions(TENANT_ROLES.owner), TENANT_ROLES.admin))
      .not.toEqual([]);
  });

  it('stops a Cashier from assigning anything above itself', () => {
    expect(canAssignRole(TENANT_ROLES.cashier, TENANT_ROLES.admin)).toBe(false);
  });

  it('declares every permission code once', () => {
    const seen = new Set<string>();
    const duplicates = ALL_PERMISSION_CODES.filter((code) => {
      if (seen.has(code)) return true;
      seen.add(code);
      return false;
    });
    expect(duplicates).toEqual([]);
  });

  it('keeps every system role in the matrix', () => {
    for (const roleName of Object.keys(SYSTEM_ROLE_PERMISSION_MATRIX)) {
      expect(tenantRolePermissions(roleName).length).toBeGreaterThan(0);
    }
  });
});
