import { NextRequest, NextResponse } from 'next/server';
import { CreateCustomRoleSchema, assignableTenantPermissionCodes } from '@packages/shared-kernel';
import { CustomRole } from '@packages/domain-identity';
import { recordAuditEntry } from '../../../../lib/audit-log';
import { ForbiddenError, handleApiError, ValidationError } from '../../../../lib/errors';
import { getActorId, getCompanyId } from '../../../../lib/auth';
import { assertTenantPermission, callerPermissionCodes } from '../../../../lib/tenant-permissions';
import { MongoTenantAdminStore, exceedingCodesForCaller } from '../../../../lib/tenant-admin-store';

const store = new MongoTenantAdminStore();

/**
 * GET /api/v1/roles — the tenant's roles, and the codes a role may be built from.
 *
 * The catalog is the tenant's own permission list, so the builder can only compose
 * codes this tenant actually has, and never a platform-realm code.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'roles.view');
    const roles = await store.listRoles(getCompanyId(request));
    return NextResponse.json({
      success: true,
      data: {
        roles: roles.map((role) => ({
          id: role.id,
          name: role.name,
          isSystemRole: role.isSystemRole,
          permissions: role.permissionCodes,
        })),
        availablePermissions: assignableTenantPermissionCodes(),
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/**
 * POST /api/v1/roles — an Owner composes a role inside their own tenant.
 *
 * The ceiling is the caller's own grants: a role can never hold a permission the
 * person composing it does not hold, and never one from the Platform Administration
 * realm. That is what makes "a role above Owner" impossible to express rather than
 * merely discouraged.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'roles.create_custom');
    await assertTenantPermission(request, 'security.roles.manage');

    const parsed = CreateCustomRoleSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const companyId = getCompanyId(request);
    const ceilingRole = await store.findRole(companyId, parsed.data.ceilingRoleId);
    if (!ceilingRole) {
      throw new ValidationError('ceilingRoleId does not belong to this tenant');
    }

    const callerCodes = callerPermissionCodes(request);
    const beyond = exceedingCodesForCaller(parsed.data.permissions, callerCodes);
    if (beyond.length > 0) {
      throw new ForbiddenError(beyond[0]);
    }

    // A custom role also cannot exceed the system role it names as its ceiling,
    // even when the caller holds more than that ceiling does.
    const beyondCeiling = exceedingCodesForCaller(
      parsed.data.permissions,
      ceilingRole.permissionCodes,
    );
    if (beyondCeiling.length > 0) {
      throw new ForbiddenError(beyondCeiling[0]);
    }

    const resolved = await store.permissionIdsForCodes(companyId, parsed.data.permissions);
    if (resolved.unknown.length > 0) {
      throw new ValidationError(`unknown permission code(s): ${resolved.unknown.join(', ')}`);
    }

    const role = CustomRole.create({
      companyId,
      name: parsed.data.name.trim(),
      ceilingSystemRoleId: ceilingRole.id,
      permissions: parsed.data.permissions,
      createdByOwnerId: getActorId(request),
    });
    await store.insertCustomRole(role, resolved.ids);

    await recordAuditEntry(request, {
      actionCode: 'role.permission_changed',
      entityType: 'role',
      entityId: role.id,
      after: { created: true, name: role.name, permissions: parsed.data.permissions },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          role: {
            id: role.id,
            name: role.name,
            isSystemRole: false,
            ceilingRoleId: ceilingRole.id,
            permissions: [...role.permissions],
          },
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
