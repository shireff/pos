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

export { getActorId };

export { getCompanyId };
