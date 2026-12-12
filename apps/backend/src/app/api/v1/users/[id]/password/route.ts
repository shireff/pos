import { NextRequest, NextResponse } from 'next/server';
import { ResetUserPasswordSchema } from '@packages/shared-kernel';
import { recordAuditEntry } from '../../../../../../lib/audit-log';
import { ForbiddenError, handleApiError, NotFoundError, ValidationError } from '../../../../../../lib/errors';
import { getCompanyId } from '../../../../../../lib/auth';
import { ScryptPasswordHasher } from '../../../../../../lib/password';
import { assertTenantPermission, callerPermissionCodes } from '../../../../../../lib/tenant-permissions';
import { MongoTenantAdminStore, exceedingCodesForCaller } from '../../../../../../lib/tenant-admin-store';

const store = new MongoTenantAdminStore();
const hasher = new ScryptPasswordHasher();

/**
 * POST /api/v1/users/[id]/password — reset another user's password.
 *
 * Owner-only by default (`users.reset_password`). The target must be a user of the
 * caller's own tenant, and must not hold a role broader than the caller's: an Admin
 * who was granted this code still cannot reset an Owner's password and take the
 * account. The new password is hashed and never recorded or returned.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'users.reset_password');

    const { id } = await context.params;
    const parsed = ResetUserPasswordSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const companyId = getCompanyId(request);
    const target = await store.findUser(companyId, id);
    if (!target) {
      throw new NotFoundError('user', id);
    }

    const callerCodes = callerPermissionCodes(request);
    for (const roleId of target.roleIds) {
      const role = await store.findRole(companyId, roleId);
      if (!role) continue;
      const beyond = exceedingCodesForCaller(role.permissionCodes, callerCodes);
      if (beyond.length > 0) {
        throw new ForbiddenError(beyond[0]);
      }
    }

    await store.updateUser(companyId, id, {
      passwordHash: await hasher.hash(parsed.data.password),
    });

    // The event is recorded; the password is not.
    await recordAuditEntry(request, {
      actionCode: 'user.password_reset',
      entityType: 'user',
      entityId: id,
      after: { resetByAnotherUser: true },
    });

    return NextResponse.json({ success: true, data: { userId: id, passwordChanged: true } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
