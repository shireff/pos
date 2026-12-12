import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

/**
 * Asserts that the authenticated user has the required purchasing permission.
 * Permission codes: purchasing.view, purchasing.create, purchasing.edit,
 * purchasing.approve, purchasing.receive, purchasing.invoice.record.
 */
export async function assertPurchasingPermission(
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
 * Best-effort extraction of the acting user id from the auth context.
 * Falls back to a system placeholder when no JWT is present (e.g. in tests).
 */
export function getActorId(request: NextRequest): string {
  try {
    const ctx = getAuthContext(request);
    if (ctx.userId) return ctx.userId;
  } catch {
    // ignore — no auth context available
  }
  return 'system';
}
