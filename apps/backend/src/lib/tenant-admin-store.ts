import { Identifier, isPlatformPermission } from '@packages/shared-kernel';
import { CustomRole, Role, User, UserBranchRole } from '@packages/domain-identity';
import { RoleCeilingEnforcer } from '@packages/domain-identity';
import { getMongoDb } from './cloud-db';

/**
 * Tenant administration: users, roles and role assignment, always inside one
 * tenant.
 *
 * Every method takes the company id from the caller's verified token (the route
 * passes `getCompanyId(request)`), never from a body, so a request cannot name
 * another tenant. Where a role or user id is supplied, it is resolved *within* that
 * company: an id from another tenant simply does not exist here.
 */

export interface TenantRoleRecord {
  id: string;
  name: string;
  isSystemRole: boolean;
  permissionIds: string[];
  permissionCodes: string[];
}

export interface TenantUserRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  isActive: boolean;
  roleIds: string[];
  roleNames: string[];
  branchIds: string[];
}

/**
 * Collection documents here are keyed by string ids, not ObjectIds, so they are
 * typed that way once instead of being cast at every call.
 */
type Doc = Record<string, unknown> & { _id: string };

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export class MongoTenantAdminStore {
  /** Roles that belong to this tenant, with their permission codes resolved. */
  public async listRoles(companyId: string): Promise<TenantRoleRecord[]> {
    const db = await getMongoDb();
    const roles = await db
      .collection<Doc>('roles')
      .find({ company_id: companyId, is_deleted: { $ne: true } })
      .toArray();

    const permissionIds = [...new Set(roles.flatMap((role) => asStringArray(role.permission_ids)))];
    const permissions =
      permissionIds.length === 0
        ? []
        : // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await db
            .collection<any>('permissions')
            .find({ _id: { $in: permissionIds }, company_id: companyId, is_deleted: { $ne: true } })
            .toArray();
    const codeById = new Map(permissions.map((p) => [String(p._id), String(p.code)]));

    return roles.map((role) => {
      const ids = asStringArray(role.permission_ids);
      return {
        id: String(role._id),
        name: String(role.name),
        isSystemRole: Boolean(role.is_system_role),
        permissionIds: ids,
        permissionCodes: ids.map((id) => codeById.get(id)).filter((c): c is string => !!c),
      };
    });
  }

  public async findRole(companyId: string, roleId: string): Promise<TenantRoleRecord | null> {
    const roles = await this.listRoles(companyId);
    return roles.find((role) => role.id === roleId) ?? null;
  }

  public async listUsers(companyId: string): Promise<TenantUserRecord[]> {
    const db = await getMongoDb();
    const users = await db
      .collection<Doc>('users')
      .find({ company_id: companyId, is_deleted: { $ne: true } })
      .toArray();
    const roles = await this.listRoles(companyId);
    const roleNameById = new Map(roles.map((role) => [role.id, role.name]));
    const assignments = await db
      .collection<Doc>('user_branch_roles')
      .find({ user_id: { $in: users.map((u) => String(u._id)) } })
      .toArray();

    return users.map((user) => {
      const mine = assignments.filter((a) => String(a.user_id) === String(user._id));
      const roleIds = [...new Set(mine.map((a) => String(a.role_id)))];
      return {
        id: String(user._id),
        name: String(user.name ?? ''),
        email: String(user.email ?? ''),
        phone: String(user.phone ?? ''),
        isActive: user.is_active !== false,
        roleIds,
        roleNames: roleIds.map((id) => roleNameById.get(id)).filter((n): n is string => !!n),
        branchIds: [...new Set(mine.map((a) => String(a.branch_id)))],
      };
    });
  }

  public async findUser(companyId: string, userId: string): Promise<TenantUserRecord | null> {
    const users = await this.listUsers(companyId);
    return users.find((user) => user.id === userId) ?? null;
  }

  public async insertUser(user: User, assignment: UserBranchRole): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<Doc>('users').insertOne({
      _id: user.id,
      company_id: user.companyId,
      name: user.name,
      phone: user.phone,
      email: user.email,
      password_hash: user.passwordHash,
      offline_pin_hash: user.offlinePinHash,
      is_active: user.isActive,
      ...(user.defaultBranchId ? { default_branch_id: user.defaultBranchId } : {}),
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });
    await db.collection<Doc>('user_branch_roles').insertOne({
      _id: Identifier.generate(),
      user_id: assignment.userId,
      branch_id: assignment.branchId,
      role_id: assignment.roleId,
      created_at: now,
    });
  }

  public async updateUser(
    companyId: string,
    userId: string,
    fields: {
      name?: string;
      email?: string;
      phone?: string;
      isActive?: boolean;
      passwordHash?: string;
      roleId?: string;
      branchId?: string;
    },
  ): Promise<void> {
    const db = await getMongoDb();
    const set: Record<string, unknown> = { updated_at: new Date() };
    if (fields.name !== undefined) set.name = fields.name;
    if (fields.email !== undefined) set.email = fields.email;
    if (fields.phone !== undefined) set.phone = fields.phone;
    if (fields.isActive !== undefined) set.is_active = fields.isActive;
    if (fields.passwordHash !== undefined) set.password_hash = fields.passwordHash;

    await db
      .collection<Doc>('users')
      .updateOne({ _id: userId, company_id: companyId }, { $set: set });

    if (fields.roleId) {
      // One role per user inside the tenant: the assignment is replaced, not added
      // to, so a demotion actually demotes.
      await db.collection<Doc>('user_branch_roles').deleteMany({ user_id: userId });
      await db.collection<Doc>('user_branch_roles').insertOne({
        _id: Identifier.generate(),
        user_id: userId,
        branch_id: fields.branchId ?? '',
        role_id: fields.roleId,
        created_at: new Date(),
      });
    }
  }

  /** The tenant's first branch, used when a new user is created without one. */
  public async defaultBranchId(companyId: string): Promise<string | null> {
    const db = await getMongoDb();
    const branch = await db
      .collection<Doc>('branches')
      .findOne({ company_id: companyId, is_deleted: { $ne: true } });
    return branch ? String(branch._id) : null;
  }

  public async insertCustomRole(role: CustomRole, permissionIds: string[]): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<Doc>('roles').insertOne({
      _id: role.id,
      company_id: role.companyId,
      name: role.name,
      is_system_role: false,
      permission_ids: permissionIds,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });
    if (permissionIds.length > 0) {
      await db.collection<Doc>('role_permissions').insertMany(
        permissionIds.map((permissionId) => ({
          _id: Identifier.generate(),
          role_id: role.id,
          permission_id: permissionId,
          created_at: now,
        })),
      );
    }
  }

  public async updateRolePermissions(
    companyId: string,
    roleId: string,
    fields: { name?: string; permissionIds?: string[] },
  ): Promise<void> {
    const db = await getMongoDb();
    const set: Record<string, unknown> = { updated_at: new Date() };
    if (fields.name !== undefined) set.name = fields.name;
    if (fields.permissionIds !== undefined) set.permission_ids = fields.permissionIds;

    await db.collection<Doc>('roles').updateOne({ _id: roleId, company_id: companyId }, { $set: set });

    if (fields.permissionIds !== undefined) {
      await db.collection<Doc>('role_permissions').deleteMany({ role_id: roleId });
      if (fields.permissionIds.length > 0) {
        await db.collection<Doc>('role_permissions').insertMany(
          fields.permissionIds.map((permissionId) => ({
            _id: Identifier.generate(),
            role_id: roleId,
            permission_id: permissionId,
            created_at: new Date(),
          })),
        );
      }
    }
  }

  /** Resolves permission codes to this tenant's permission rows. */
  public async permissionIdsForCodes(
    companyId: string,
    codes: readonly string[],
  ): Promise<{ ids: string[]; unknown: string[] }> {
    const db = await getMongoDb();
    const docs = await db
      .collection<Doc>('permissions')
      .find({ company_id: companyId, code: { $in: [...codes] }, is_deleted: { $ne: true } })
      .toArray();
    const idByCode = new Map(docs.map((doc) => [String(doc.code), String(doc._id)]));
    const ids: string[] = [];
    const unknown: string[] = [];
    for (const code of codes) {
      const id = idByCode.get(code);
      if (id) ids.push(id);
      else unknown.push(code);
    }
    return { ids, unknown };
  }
}

/**
 * Refuses a role composition that reaches beyond the caller's own grants, or into
 * the Platform Administration realm.
 *
 * The ceiling is the caller's own permission set, taken from their verified token:
 * a role may never grant what the person composing it does not hold. Platform codes
 * are refused outright, whoever asks.
 */
export function exceedingCodesForCaller(
  requested: readonly string[],
  callerCodes: readonly string[],
): string[] {
  const held = new Set(callerCodes);
  const platform = requested.filter((code) => isPlatformPermission(code));
  const beyond = RoleCeilingEnforcer.exceedingPermissions(requested, [...held]);
  return [...new Set([...platform, ...beyond])];
}
