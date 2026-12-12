import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PlatformAdminAction } from '@packages/domain-platform-admin';
import { NotFoundError, ValidationError, handleApiError } from '../../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../../lib/platform-admin-actor';
import { platformAdminActionRepository } from '../../../../../../../lib/platform-admin-audit';
import { MongoTenantAdminStore } from '../../../../../../../lib/tenant-admin-store';

/**
 * Changing what a user is.
 *
 * The role is replaced on the assignment, not added beside it, so a demotion
 * actually demotes: the person keeps their account, their history and their
 * password, and loses the permissions with the role. That is the point of
 * changing a role rather than recreating a user.
 */
const store = new MongoTenantAdminStore();

const ChangeRoleSchema = z.object({
  roleId: z.string().min(1, 'Choose what this user is'),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ companyId: string; userId: string }> },
): Promise<NextResponse> {
  const { companyId, userId } = await context.params;
  try {
    const { adminId } = await requirePlatformAdminActor(request);

    const parsed = ChangeRoleSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const user = await store.findUser(companyId, userId);
    if (!user) {
      return handleApiError(new NotFoundError('user', userId), request);
    }

    const role = await store.findRole(companyId, parsed.data.roleId);
    if (!role) {
      throw new ValidationError('roleId does not belong to this client');
    }

    const branchId = user.branchIds[0] ?? (await store.defaultBranchId(companyId)) ?? undefined;
    await store.updateUser(companyId, userId, { roleId: role.id, branchId });

    await platformAdminActionRepository.record(
      PlatformAdminAction.record({
        platformAdminId: adminId,
        targetCompanyId: companyId,
        actionCode: 'user_role_changed',
        reason: parsed.data.reason,
        beforeJson: JSON.stringify({ userId, roleIds: user.roleIds, roleNames: user.roleNames }),
        afterJson: JSON.stringify({ userId, roleIds: [role.id], roleNames: [role.name] }),
      }),
    );

    return NextResponse.json(
      {
        success: true,
        data: {
          user: { ...user, roleIds: [role.id], roleNames: [role.name] },
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
