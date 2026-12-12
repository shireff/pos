import { NextRequest } from 'next/server';
import { Db } from 'mongodb';
import {
  ForbiddenError,
  PlatformAdminTokenInvalidError,
  PlatformAdminTokenMissingError,
  TenantTokenOnPlatformRouteError,
  UnauthorizedError,
} from './errors';
import { getMongoDb } from './cloud-db';
import { t } from './i18n';
import { isTenantRealmToken, verifyPlatformAdminToken, verifyTenantAccessToken } from './token';

export interface AuthenticatedRequest extends NextRequest {
  userId?: string;
  companyId?: string;
  branchId?: string;
  role?: string;
}

async function getDatabase(): Promise<Db> {
  return getMongoDb();
}

async function findOwnerRoleId(companyId: string): Promise<string | null> {
  const db = await getDatabase();
  const ownerRole = await db.collection<{ _id: string }>('roles').findOne(
    {
      company_id: companyId,
      name: 'Owner',
      is_deleted: { $ne: true },
    },
    { projection: { _id: 1 } },
  );
  return ownerRole?._id ?? null;
}

async function isOwner(userId: string, companyId: string): Promise<boolean> {
  const ownerRoleId = await findOwnerRoleId(companyId);
  if (!ownerRoleId) {
    return false;
  }

  const db = await getDatabase();
  return (
    (await db.collection('user_branch_roles').findOne({
      user_id: userId,
      role_id: ownerRoleId,
    })) !== null
  );
}

async function findRoleIdsForBranch(userId: string, branchId: string): Promise<string[]> {
  const db = await getDatabase();
  const roles = await db
    .collection<{ role_id: string }>('user_branch_roles')
    .find({ user_id: userId, branch_id: branchId })
    .project({ role_id: 1, _id: 0 })
    .toArray();

  return roles.map((role) => role.role_id);
}

async function findPermissionCodesForRoleIds(
  roleIds: string[],
  companyId: string,
): Promise<Set<string>> {
  if (roleIds.length === 0) {
    return new Set();
  }

  const db = await getDatabase();
  const rolePermissions = await db
    .collection<{ permission_id: string }>('role_permissions')
    .find({ role_id: { $in: roleIds } })
    .project({ permission_id: 1, _id: 0 })
    .toArray();

  const permissionIds = [...new Set(rolePermissions.map((rp) => rp.permission_id))];
  if (permissionIds.length === 0) {
    return new Set();
  }

  const permissions = await db
    .collection<{ code: string }>('permissions')
    .find({ _id: { $in: permissionIds }, company_id: companyId, is_deleted: { $ne: true } })
    .project({ code: 1, _id: 0 })
    .toArray();

  return new Set(permissions.map((permission) => permission.code));
}

async function resolvePermissions(
  userId: string,
  companyId: string,
  branchId: string,
): Promise<Set<string>> {
  if (await isOwner(userId, companyId)) {
    return new Set(['*']);
  }

  const roleIds = await findRoleIdsForBranch(userId, branchId);
  return findPermissionCodesForRoleIds(roleIds, companyId);
}


export async function requirePermission(
  requiredCode: string,
): Promise<(request: AuthenticatedRequest) => Promise<void>> {
  return async (request: AuthenticatedRequest) => {
    if (!request.userId || !request.companyId || !request.branchId) {
      throw new UnauthorizedError(t('auth.missingContext', undefined, request));
    }

    const userPermissions = await resolvePermissions(
      request.userId,
      request.companyId,
      request.branchId,
    );

    if (!userPermissions.has('*') && !userPermissions.has(requiredCode)) {
      throw new ForbiddenError(requiredCode);
    }
  };
}

/** The verified identity of the platform administrator making the call. */
export interface PlatformAdminIdentity {
  adminId: string;
}

/**
 * The one gate every platform-admin route runs before it touches storage
 * (Security.md §11.1, Architecture.md §3.1).
 *
 * It returns the acting admin's id so routes can attribute the mutation to the
 * real actor instead of looking an admin up for themselves. Three failure modes
 * are kept distinct on purpose:
 *
 *   - no bearer credential            -> PLATFORM_ADMIN_TOKEN_MISSING
 *   - a tenant token was presented    -> TENANT_TOKEN_ON_PLATFORM_ROUTE
 *   - anything else (forged, expired,
 *     wrong audience, wrong key)      -> PLATFORM_ADMIN_TOKEN_INVALID
 *
 * A tenant token is checked for explicitly rather than left to fall through:
 * "a tenant session was used here" is the signal worth surfacing, and a generic
 * 401 would hide it. No tenant identity is ever returned from this function, so
 * a tenant token cannot become an admin identity by being recognised.
 */
export async function requirePlatformAdmin(
  request: AuthenticatedRequest,
): Promise<PlatformAdminIdentity> {
  const authHeader = request.headers.get('Authorization');
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1];

  if (!token) {
    throw new PlatformAdminTokenMissingError();
  }

  const payload = verifyPlatformAdminToken(token);
  if (payload) {
    return { adminId: payload.adminId };
  }

  if (isTenantRealmToken(token)) {
    throw new TenantTokenOnPlatformRouteError();
  }

  throw new PlatformAdminTokenInvalidError();
}

export function parseAccessToken(request: NextRequest): {
  userId: string;
  companyId: string;
  branchId: string;
  role: string;
} {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new UnauthorizedError(t('auth.missingToken', undefined, request));
  }

  const token = authHeader.slice(7);
  const payload = verifyTenantAccessToken(token);

  if (!payload) {
    throw new UnauthorizedError(t('auth.expiredToken', undefined, request));
  }

  return {
    userId: payload.userId,
    companyId: payload.companyId,
    branchId: payload.branchId ?? '',
    role: payload.role ?? 'User',
  };
}
