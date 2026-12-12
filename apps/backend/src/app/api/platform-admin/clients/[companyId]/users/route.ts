import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { User, UserBranchRole } from '@packages/domain-identity';
import { PlatformAdminAction } from '@packages/domain-platform-admin';
import { ValidationError, handleApiError } from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { platformAdminActionRepository } from '../../../../../../lib/platform-admin-audit';
import { ScryptPasswordHasher } from '../../../../../../lib/password';
import { MongoTenantAdminStore } from '../../../../../../lib/tenant-admin-store';

/**
 * The client's users, managed from the master panel.
 *
 * The role is not inferred from anything: it is chosen explicitly from the
 * client's own role catalogue, which is seeded from the product's system roles.
 * A user cannot be created without one, and the catalogue is read from the
 * tenant rather than from a list in this file — a role the product does not
 * define for that client cannot be assigned.
 */
const store = new MongoTenantAdminStore();
const hasher = new ScryptPasswordHasher();

const CreateUserSchema = z.object({
  name: z.string().trim().min(1, 'A name is required'),
  email: z.string().trim().email('A valid email is required'),
  phone: z.string().trim().optional(),
  password: z.string().min(8, 'The initial password must be at least 8 characters'),
  /** Required: a user without a role could do nothing, and that is not a state. */
  roleId: z.string().min(1, 'Choose what this user is'),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);

    const [users, roles] = await Promise.all([
      store.listUsers(companyId),
      store.listRoles(companyId),
    ]);

    return NextResponse.json(
      {
        success: true,
        data: {
          users: users.map((user) => ({
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            isActive: user.isActive,
            roleIds: user.roleIds,
            roleNames: user.roleNames,
          })),
          roles: roles.map((role) => ({
            id: role.id,
            name: role.name,
            isSystemRole: role.isSystemRole,
          })),
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    const { adminId } = await requirePlatformAdminActor(request);

    const parsed = CreateUserSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    // The role must exist in this client's catalogue. A role id from another
    // client does not exist here, so there is nothing to assign.
    const role = await store.findRole(companyId, parsed.data.roleId);
    if (!role) {
      throw new ValidationError('roleId does not belong to this client');
    }

    const branchId = await store.defaultBranchId(companyId);
    if (!branchId) {
      throw new ValidationError('this client has no branch to assign the user to');
    }

    const user = User.create({
      companyId,
      name: parsed.data.name,
      phone: parsed.data.phone ?? '',
      email: parsed.data.email.toLowerCase(),
      passwordHash: await hasher.hash(parsed.data.password),
      isActive: true,
      defaultBranchId: branchId,
    });

    await store.insertUser(
      user,
      UserBranchRole.create({ userId: user.id, branchId, roleId: role.id }),
    );

    await platformAdminActionRepository.record(
      PlatformAdminAction.record({
        platformAdminId: adminId,
        targetCompanyId: companyId,
        actionCode: 'user_created',
        reason: parsed.data.reason,
        beforeJson: JSON.stringify({ exists: false }),
        afterJson: JSON.stringify({ userId: user.id, roleId: role.id, roleName: role.name }),
      }),
    );

    return NextResponse.json(
      {
        success: true,
        data: {
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            isActive: true,
            roleIds: [role.id],
            roleNames: [role.name],
          },
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
