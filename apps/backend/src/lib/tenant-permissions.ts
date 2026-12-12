import { NextRequest } from 'next/server';
import { isPlatformPermission } from '@packages/shared-kernel';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

/**
 * Asserts that the caller holds a permission inside their own tenant.
 *
 * Two rules, both enforced here rather than in each screen:
 *  - the codes come from the verified token and nowhere else;
 *  - a Platform Administration code can never be satisfied by a tenant session,
 *    whatever the token claims. The two realms have separate signing keys, and a
 *    tenant token that listed `platform.accounts.suspend` must still be refused.
 */
export async function assertTenantPermission(
  request: NextRequest,
  requiredPermission: string,
): Promise<void> {
  if (isPlatformPermission(requiredPermission)) {
    throw new ForbiddenError(requiredPermission);
  }

  const ctx = getAuthContext(request);
  const permissions = new Set<string>(ctx.branchRoles ?? []);

  if (permissions.has(requiredPermission)) return;

  throw new ForbiddenError(requiredPermission);
}

/** The permission codes the caller's token carries, for ceiling comparisons. */
export function callerPermissionCodes(request: NextRequest): string[] {
  return [...(getAuthContext(request).branchRoles ?? [])];
}
