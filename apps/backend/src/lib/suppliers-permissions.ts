import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

/**
 * The supplier routes check the permission codes the tenant catalogue actually
 * contains: `purchasing.supplier.view` to read a supplier, and
 * `purchasing.supplier.manage` to add, edit, archive or restore one.
 *
 * They used to check `suppliers.view`, `suppliers.create`, `suppliers.edit`,
 * `suppliers.ledger.*` and `suppliers.performance.view`, none of which exists in
 * ALL_PERMISSION_CODES: no role could hold them, so every supplier endpoint
 * answered 403 to every user, the Owner included. A code nothing grants is not a
 * permission, it is a locked door with no key.
 *
 * The two purchasing codes are the ones the Permission Matrix gives the Owner and
 * the Company Administrator, and neither is granted to a Cashier: adding a vendor
 * is a back-office decision, not something a till does.
 */
export async function assertSuppliersPermission(
  request: NextRequest,
  requiredPermission: string,
): Promise<void> {
  // The caller's permission codes come from the verified tenant token and
  // nowhere else. A header the client can set is not an authorization source:
  // it would let an unauthenticated caller grant itself any permission.
  const ctx = getAuthContext(request);
  const permissions = new Set<string>(ctx.branchRoles ?? []);

  if (permissions.has(requiredPermission) || permissions.has('*')) return;

  throw new ForbiddenError(requiredPermission);
}

export function getActorId(request: NextRequest): string {
  try {
    const ctx = getAuthContext(request);
    if (ctx.userId) return ctx.userId;
  } catch {
    // ignore — no auth context available
  }
  return 'system';
}
