import { getMongoDb } from './cloud-db';

interface Doc {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
  _id: string;
}

/**
 * The permission codes a user's roles grant, resolved from the database.
 *
 * Both sign-in paths need exactly this, and a second copy would be a second place
 * for a permission to go missing, so it lives here once. Codes come from the
 * roles assigned to the user in this company; a role or permission that has been
 * deleted grants nothing.
 */
export async function resolvePermissionCodes(
  userId: string,
  companyId: string,
): Promise<string[]> {
  const db = await getMongoDb();

  const branchRoleRows = await db
    .collection<Doc>('user_branch_roles')
    .find({ user_id: userId })
    .toArray();
  const roleIds = [...new Set(branchRoleRows.map((row) => String(row.role_id)))];
  if (roleIds.length === 0) return [];

  const roleDocs = await db
    .collection<Doc>('roles')
    .find({ _id: { $in: roleIds }, company_id: companyId, is_deleted: { $ne: true } })
    .toArray();
  const permissionIds = [
    ...new Set(roleDocs.flatMap((role) => (Array.isArray(role.permission_ids) ? role.permission_ids as string[] : []))),
  ];
  if (permissionIds.length === 0) return [];

  const permissionDocs = await db
    .collection<Doc>('permissions')
    .find({ _id: { $in: permissionIds }, company_id: companyId, is_deleted: { $ne: true } })
    .toArray();

  return permissionDocs.map((permission) => String(permission.code));
}
