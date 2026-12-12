import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

/**
 * Asserts the caller holds a sync/device permission (e.g. sync.device.revoke).
 *
 * Permission codes come from the verified tenant token and nowhere else: a
 * client-set header would let an unauthenticated caller grant itself anything.
 */
export async function assertSyncPermission(
  request: NextRequest,
  requiredPermission: string,
): Promise<void> {
  const ctx = getAuthContext(request);
  const permissions = new Set<string>(ctx.branchRoles ?? []);

  if (permissions.has(requiredPermission) || permissions.has('*')) return;

  throw new ForbiddenError(requiredPermission);
}
