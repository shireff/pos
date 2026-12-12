import { NextRequest, NextResponse } from 'next/server';
import { UpdateTenantUserSchema } from '@packages/shared-kernel';
import { recordAuditEntry } from '../../../../../lib/audit-log';
import { ForbiddenError, handleApiError, NotFoundError, ValidationError } from '../../../../../lib/errors';
import { getCompanyId } from '../../../../../lib/auth';
import { assertTenantPermission, callerPermissionCodes } from '../../../../../lib/tenant-permissions';
import { MongoTenantAdminStore, exceedingCodesForCaller } from '../../../../../lib/tenant-admin-store';

const store = new MongoTenantAdminStore();

/**
 * PATCH /api/v1/users/[id] — edit a user of the caller's own tenant.
 *
 * The user is looked up inside the caller's company, so an id from another tenant
 * resolves to nothing. A role change is checked against the caller's own grants, and
 * against the target's current role: an Admin can neither promote someone above
 * themselves nor demote an Owner.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'users.edit');

    const { id } = await context.params;
    const parsed = UpdateTenantUserSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const companyId = getCompanyId(request);
    const target = await store.findUser(companyId, id);
    if (!target) {
      throw new NotFoundError('user', id);
    }

    const callerCodes = callerPermissionCodes(request);
    const targetRoles = await Promise.all(target.roleIds.map((roleId) => store.findRole(companyId, roleId)));
    for (const role of targetRoles) {
      if (!role) continue;
      const beyond = exceedingCodesForCaller(role.permissionCodes, callerCodes);
      if (beyond.length > 0) {
        throw new ForbiddenError(beyond[0]);
      }
    }

    let roleId: string | undefined;
    if (parsed.data.roleId) {
      const role = await store.findRole(companyId, parsed.data.roleId);
      if (!role) throw new ValidationError('roleId does not belong to this tenant');
      const beyond = exceedingCodesForCaller(role.permissionCodes, callerCodes);
      if (beyond.length > 0) throw new ForbiddenError(beyond[0]);
      roleId = role.id;
    }

    await store.updateUser(companyId, id, {
      name: parsed.data.name,
      email: parsed.data.email?.trim().toLowerCase(),
      phone: parsed.data.phone,
      isActive: parsed.data.isActive,
      roleId,
      branchId: target.branchIds[0],
    });

    await recordAuditEntry(request, {
      actionCode: 'role.permission_changed',
      entityType: 'user',
      entityId: id,
      before: { roleIds: target.roleIds, isActive: target.isActive },
      after: { roleIds: roleId ? [roleId] : target.roleIds, isActive: parsed.data.isActive },
    });

    const updated = await store.findUser(companyId, id);
    return NextResponse.json({ success: true, data: { user: updated } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
