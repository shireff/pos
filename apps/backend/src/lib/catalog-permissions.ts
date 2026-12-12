import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

/**
 * Asserts that the authenticated user has the required catalog permission.
 *
 * Permission source: the `branchRoles` claim of the verified tenant token,
 * populated at login with the permission codes of the user's role assignments.
 * There is deliberately no header fallback — a client-set header would let an
 * unauthenticated caller grant itself any permission.
 */
export async function assertCatalogPermission(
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
