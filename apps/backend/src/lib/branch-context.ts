import { getMongoDb } from './cloud-db';

interface Doc {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
  _id: string;
}

/**
 * The branch a person works in.
 *
 * A till belongs to one branch, and the API needs that branch for the shift, the
 * sale, the purchase order and the settings it writes. Until now the only copy of
 * that id lived in the device's local storage and the only screen that filled it
 * was the e-invoicing settings page, where a person typed a UUID by hand: a shop
 * that had just been created could not open a shift at all. The assignment the
 * person was given is the source of that fact, so it is read from there.
 *
 * A person assigned to several branches gets the one their first assignment names,
 * which is the branch provisioning gave them when the shop was created.
 */
export interface BranchContext {
  branchId: string;
  branchName: string;
}

export async function resolvePrimaryBranch(
  userId: string,
  companyId: string,
): Promise<BranchContext | null> {
  const db = await getMongoDb();
  const assignment = await db
    .collection<Doc>('user_branch_roles')
    .findOne({ user_id: userId }, { sort: { created_at: 1 } });
  if (!assignment || typeof assignment.branch_id !== 'string') return null;

  const branch = await db
    .collection<Doc>('branches')
    .findOne({ _id: assignment.branch_id, company_id: companyId });
  if (!branch) return null;

  return { branchId: String(branch._id), branchName: String(branch.name ?? '') };
}
