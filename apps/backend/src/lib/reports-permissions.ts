import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getActorId, getAuthContext, getCompanyId } from './auth';

export async function assertReportsPermission(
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

/**
 * Passes when the caller holds any one of the listed permission codes.
 *
 * A report that several roles reach by different codes (the shift summary is
 * `reports.view.sales` for a manager and `sales.shift.reconciliation.view` for
 * the cashier whose shift it is) still has to name them explicitly, so the
 * scoping rules in Permission_Matrix.md stay the source of who may look.
 */
export async function assertAnyReportsPermission(
  request: NextRequest,
  requiredPermissions: readonly string[],
): Promise<void> {
  const ctx = getAuthContext(request);
  const permissions = new Set<string>(ctx.branchRoles ?? []);

  if (permissions.has('*')) return;
  if (requiredPermissions.some((code) => permissions.has(code))) return;

  throw new ForbiddenError(requiredPermissions.join('|'));
}

export { getActorId };

export { getCompanyId };
