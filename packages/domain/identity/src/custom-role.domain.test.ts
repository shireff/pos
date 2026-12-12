import { describe, it, expect } from 'vitest';
import { CustomRole } from './aggregates/custom-role.aggregate';
import { RoleCeilingEnforcer, RoleCeilingViolationError } from './domain-services/role-ceiling-enforcer.service';

const ceiling = ['catalog.view', 'catalog.edit', 'customers.view'];

function role(permissions: string[] = ['catalog.view']): CustomRole {
  return CustomRole.create({
    companyId: 'c1',
    name: 'Cashier plus',
    ceilingSystemRoleId: 'cashier',
    permissions,
    createdByOwnerId: 'owner-1',
  });
}

describe('CustomRole', () => {
  it('starts with the permissions it was created with, de-duplicated', () => {
    const created = role(['catalog.view', 'catalog.view', 'customers.view']);
    expect(created.permissions).toEqual(['catalog.view', 'customers.view']);
    expect(created.isDeleted).toBe(false);
  });

  it('refuses an empty name', () => {
    expect(() =>
      CustomRole.create({
        companyId: 'c1',
        name: '   ',
        ceilingSystemRoleId: 'cashier',
        permissions: [],
        createdByOwnerId: 'owner-1',
      }),
    ).toThrow('name is required');
  });

  it('archives instead of deleting', () => {
    const created = role();
    created.archive();
    expect(created.isDeleted).toBe(true);
  });

  it('clones under a new id and name with the same ceiling and permissions', () => {
    const original = role(['catalog.view']);
    const copy = original.clone('Cashier plus copy', 'owner-2');

    expect(copy.id).not.toBe(original.id);
    expect(copy.name).toBe('Cashier plus copy');
    expect(copy.ceilingSystemRoleId).toBe('cashier');
    expect(copy.permissions).toEqual(['catalog.view']);
    expect(copy.createdByOwnerId).toBe('owner-2');
  });
});

describe('RoleCeilingEnforcer', () => {
  it('accepts a permission set inside the ceiling', () => {
    expect(RoleCeilingEnforcer.isWithinCeiling(['catalog.view'], ceiling)).toBe(true);
    expect(RoleCeilingEnforcer.exceedingPermissions(['catalog.view'], ceiling)).toEqual([]);
  });

  it('reports exactly the permissions that exceed the ceiling', () => {
    expect(
      RoleCeilingEnforcer.exceedingPermissions(['catalog.view', 'payments.refund'], ceiling),
    ).toEqual(['payments.refund']);
  });

  it('treats an unknown permission code as exceeding the ceiling', () => {
    expect(RoleCeilingEnforcer.exceedingPermissions(['made.up.code'], ceiling)).toEqual([
      'made.up.code',
    ]);
  });

  it('fails with a violation carrying the offending permissions and the ceiling role', () => {
    const result = RoleCeilingEnforcer.validate(
      ['catalog.view', 'payments.refund'],
      'cashier',
      ceiling,
    );

    expect(result.isFail()).toBe(true);
    const error = result.getError();
    expect(error).toBeInstanceOf(RoleCeilingViolationError);
    expect(error.offendingPermissions).toEqual(['payments.refund']);
    expect(error.ceilingSystemRoleId).toBe('cashier');
  });

  it('succeeds when the set is within the ceiling', () => {
    const result = RoleCeilingEnforcer.validate(['catalog.edit'], 'cashier', ceiling);
    expect(result.isOk()).toBe(true);
  });

  it('does not let a role escape its ceiling through duplicates', () => {
    const requested = ['catalog.view', 'catalog.view', 'catalog.view'];
    expect(RoleCeilingEnforcer.exceedingPermissions(requested, ceiling)).toEqual([]);
  });
});
