import {
  SYSTEM_ROLE_PERMISSION_MATRIX,
  TENANT_PERMISSION_CODES,
  isPlatformPermission,
} from './permission-matrix';

/**
 * The three roles a tenant is provisioned with.
 *
 * The product's model is three levels, and this is the one place the names are
 * mapped onto the system-role matrix (Permission_Matrix.md). Everything else — the
 * permission checks, the role builder, the ceiling enforcer — works from permission
 * codes, never from a role name tested in a screen. A role name is a label on a
 * set of codes; the codes are the authority.
 *
 *  - Cashier: sell, take returns, add and edit items with their images, build the
 *    menu's sub-groups.
 *  - Admin: everything a cashier can do, plus the back office (users, catalog
 *    structure, purchasing, reports).
 *  - Owner: everything inside that one tenant, including its users, its passwords
 *    and its receipt settings — and nothing in the platform realm.
 */
export const TENANT_ROLES = {
  owner: 'Owner',
  admin: 'Company Administrator',
  cashier: 'Cashier',
} as const;

export type TenantRoleKey = keyof typeof TENANT_ROLES;

/** The three role names, lowest rank first. */
export const TENANT_ROLE_NAMES: readonly string[] = [
  TENANT_ROLES.cashier,
  TENANT_ROLES.admin,
  TENANT_ROLES.owner,
];

/**
 * Rank used for "may this actor assign that role" decisions. Higher is broader.
 * Roles outside the three-role model (Branch Manager, Accountant, …) keep the
 * matrix's own meaning and rank below Admin: the three-role model is the tenant's
 * baseline, not a replacement for the wider catalog.
 */
const ROLE_RANK: Readonly<Record<string, number>> = {
  [TENANT_ROLES.cashier]: 10,
  [TENANT_ROLES.admin]: 20,
  [TENANT_ROLES.owner]: 30,
};

/** Rank of a system role; anything not in the three-role model ranks below Cashier. */
export function roleRank(roleName: string): number {
  return ROLE_RANK[roleName] ?? 0;
}

/** The permission codes a system role holds by default. Unknown roles hold nothing. */
export function tenantRolePermissions(roleName: string): readonly string[] {
  return SYSTEM_ROLE_PERMISSION_MATRIX[roleName] ?? [];
}

/**
 * Whether `actorRole` may assign `targetRole`.
 *
 * An actor may never assign a role that outranks their own — that is how an Admin
 * would otherwise hand themselves Owner. Equal rank is allowed: an Owner adding a
 * second Owner is the client's own decision.
 */
export function canAssignRole(actorRole: string, targetRole: string): boolean {
  return roleRank(actorRole) >= roleRank(targetRole);
}

/**
 * The permission codes a request may compose into a tenant role: the tenant codes
 * only, and never anything from the Platform Administration realm.
 */
export function assignableTenantPermissionCodes(): readonly string[] {
  return TENANT_PERMISSION_CODES;
}

/**
 * The codes in `requested` that the acting role does not itself hold, plus any
 * platform-realm code regardless of who asked.
 *
 * This is the ceiling in one function: a role may never be composed to exceed the
 * role composing it, and no tenant role may reach the platform realm at all.
 */
export function permissionsExceedingRole(
  requested: readonly string[],
  actorRole: string,
): string[] {
  const held = new Set(tenantRolePermissions(actorRole));
  return [...new Set(requested)].filter((code) => isPlatformPermission(code) || !held.has(code));
}
