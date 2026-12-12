/**
 * Barrel for the permission model, so a test imports one path instead of reaching
 * into two sibling modules. Not exported from the package index: consumers use
 * `@packages/shared-kernel`.
 */
export {
  ALL_PERMISSION_CODES,
  SYSTEM_ROLE_PERMISSION_MATRIX,
  PLATFORM_PERMISSION_CODES,
  TENANT_PERMISSION_CODES,
  isPlatformPermission,
} from './permission-matrix';
export {
  TENANT_ROLES,
  TENANT_ROLE_NAMES,
  roleRank,
  tenantRolePermissions,
  canAssignRole,
  assignableTenantPermissionCodes,
  permissionsExceedingRole,
} from './tenant-roles';
