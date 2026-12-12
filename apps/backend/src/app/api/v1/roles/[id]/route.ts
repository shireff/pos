import { NextRequest, NextResponse } from 'next/server';
import { UpdateCustomRoleSchema } from '@packages/shared-kernel';
import { recordAuditEntry } from '../../../../../lib/audit-log';
import { ForbiddenError, handleApiError, NotFoundError, ValidationError } from '../../../../../lib/errors';
import { getCompanyId } from '../../../../../lib/auth';
import { assertTenantPermission, callerPermissionCodes } from '../../../../../lib/tenant-permissions';
import { MongoTenantAdminStore, exceedingCodesForCaller } from '../../../../../lib/tenant-admin-store';

const store = new MongoTenantAdminStore();

/**
 * PATCH /api/v1/roles/[id] — rename a custom role or change what it grants.
 *
 * A system role is never editable: the three-role model is the tenant's baseline,
 * and the Owner's way to change what someone sees is to build a custom role beside
 * it. Every change is re-checked against the caller's own grants.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'roles.edit');

    const { id } = await context.params;
    const parsed = UpdateCustomRoleSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const companyId = getCompanyId(request);
    const role = await store.findRole(companyId, id);
    if (!role) throw new NotFoundError('role', id);
    if (role.isSystemRole) {
      throw new ValidationError('a system role cannot be edited; build a custom role instead');
    }

    const callerCodes = callerPermissionCodes(request);
    let permissionIds: string[] | undefined;

    if (parsed.data.permissions) {
      const beyond = exceedingCodesForCaller(parsed.data.permissions, callerCodes);
      if (beyond.length > 0) throw new ForbiddenError(beyond[0]);

      const resolved = await store.permissionIdsForCodes(companyId, parsed.data.permissions);
      if (resolved.unknown.length > 0) {
        throw new ValidationError(`unknown permission code(s): ${resolved.unknown.join(', ')}`);
      }
      permissionIds = resolved.ids;
    }

    await store.updateRolePermissions(companyId, id, {
      name: parsed.data.name?.trim(),
      permissionIds,
    });

    await recordAuditEntry(request, {
      actionCode: 'role.permission_changed',
      entityType: 'role',
      entityId: id,
      before: { name: role.name, permissions: role.permissionCodes },
      after: { name: parsed.data.name ?? role.name, permissions: parsed.data.permissions ?? role.permissionCodes },
    });

    const updated = await store.findRole(companyId, id);
    return NextResponse.json({ success: true, data: { role: updated } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
