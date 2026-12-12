import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getActorId, getAuthContext, getCompanyId } from './auth';

export function assertAiAssistantPermission(request: NextRequest): void {
  assertPermission(request, 'ai.assistant');
}

export function assertAiViewPermission(request: NextRequest): void {
  assertPermission(request, 'ai.view');
}

function assertPermission(request: NextRequest, requiredPermission: string): void {
  // Permission codes come from the verified tenant token and nowhere else.
  const ctx = getAuthContext(request);
  const permissions = new Set<string>(ctx.branchRoles ?? []);

  if (permissions.has(requiredPermission) || permissions.has('*')) return;

  throw new ForbiddenError(requiredPermission);
}

export { getActorId };

export { getCompanyId };
