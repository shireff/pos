import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getActorId, getAuthContext, getCompanyId } from './auth';

/**
 * Asserts that the authenticated user has the required sales permission.
 * Permission codes: sales.create, sales.view, sales.void, sales.return.create,
 * sales.refund.approve, sales.cash_drawer.open_no_sale, sales.shift.open_close,
 * sales.shift.reconciliation.view.
 */
export async function assertSalesPermission(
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

/** Best-effort extraction of the acting user id from the auth context. */
export { getActorId };

/** Extracts the company id from auth context, falling back to a header/body default. */
export { getCompanyId };
