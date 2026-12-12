import { describe, expect, it } from 'vitest';
import { roleLabel, sortRoles } from './roles';

describe('roleLabel', () => {
  it('names the admin the way a shop does, without inventing a role', () => {
    expect(roleLabel('Company Administrator')).toBe('Admin (head cashier)');
  });

  it('leaves every other role alone', () => {
    expect(roleLabel('Owner')).toBe('Owner');
    expect(roleLabel('Cashier')).toBe('Cashier');
    expect(roleLabel('Shift Lead')).toBe('Shift Lead');
  });
});

describe('sortRoles', () => {
  it('puts the product roles in their own order and the client roles after them', () => {
    const sorted = sortRoles([
      { name: 'Shift Lead' },
      { name: 'Cashier' },
      { name: 'Company Administrator' },
      { name: 'Owner' },
    ]).map((role) => role.name);
    expect(sorted).toEqual(['Owner', 'Company Administrator', 'Cashier', 'Shift Lead']);
  });
});
