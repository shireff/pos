import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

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

export function getActorId(request: NextRequest): string {
  try { const ctx = getAuthContext(request); if (ctx.userId) return ctx.userId; } catch { /* empty */ }
  return 'system';
}

export function getCompanyId(request: NextRequest, fallback = 'company-1'): string {
  try { const ctx = getAuthContext(request); if (ctx.companyId) return ctx.companyId; } catch { /* empty */ }
  const header = request.headers.get('x-company-id');
  return header ?? fallback;
}
