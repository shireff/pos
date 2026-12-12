import { NextRequest, NextResponse } from 'next/server';
import { CreateTenantUserSchema } from '@packages/shared-kernel';
import { User, UserBranchRole } from '@packages/domain-identity';
import { recordAuditEntry } from '../../../../lib/audit-log';
import { ForbiddenError, handleApiError, ValidationError } from '../../../../lib/errors';
import { getCompanyId } from '../../../../lib/auth';
import { ScryptPasswordHasher } from '../../../../lib/password';
import { assertTenantPermission, callerPermissionCodes } from '../../../../lib/tenant-permissions';
import { MongoTenantAdminStore, exceedingCodesForCaller } from '../../../../lib/tenant-admin-store';

const store = new MongoTenantAdminStore();
const hasher = new ScryptPasswordHasher();

/** GET /api/v1/users — the users of the caller's own tenant. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'users.view');
    const users = await store.listUsers(getCompanyId(request));
    return NextResponse.json({ success: true, data: { users } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/**
 * POST /api/v1/users — an Owner (or Admin) creates a user inside their tenant.
 *
 * The role must belong to this tenant, and it may not grant anything the caller
 * does not hold themselves: that ceiling is what stops an Admin from creating an
 * Owner, and it is checked against the caller's verified permissions rather than
 * against a role name the request supplies.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'users.create');
    await assertTenantPermission(request, 'roles.assign');

    const parsed = CreateTenantUserSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const companyId = getCompanyId(request);
    const role = await store.findRole(companyId, parsed.data.roleId);
    if (!role) {
      // A role id from another tenant is not "forbidden" here: it does not exist in
      // this tenant, so there is nothing to assign.
      throw new ValidationError('roleId does not belong to this tenant');
    }

    const beyond = exceedingCodesForCaller(role.permissionCodes, callerPermissionCodes(request));
    if (beyond.length > 0) {
      throw new ForbiddenError(beyond[0]);
    }

    const branchId = await store.defaultBranchId(companyId);
    if (!branchId) {
      throw new ValidationError('this tenant has no branch to assign the user to');
    }

    const user = User.create({
      companyId,
      name: parsed.data.name.trim(),
      phone: parsed.data.phone?.trim() ?? '',
      email: parsed.data.email.trim().toLowerCase(),
      passwordHash: await hasher.hash(parsed.data.password),
      isActive: true,
      defaultBranchId: branchId,
    });

    await store.insertUser(
      user,
      UserBranchRole.create({ userId: user.id, branchId, roleId: role.id }),
    );

    await recordAuditEntry(request, {
      actionCode: 'role.permission_changed',
      entityType: 'user',
      entityId: user.id,
      after: { created: true, roleId: role.id, roleName: role.name },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            isActive: user.isActive,
            roleIds: [role.id],
            roleNames: [role.name],
          },
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
