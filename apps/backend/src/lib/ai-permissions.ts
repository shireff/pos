import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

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

export function getActorId(request: NextRequest): string {
  try {
    const ctx = getAuthContext(request);
    if (ctx.userId) return ctx.userId;
  } catch {
    // ignore
  }
  return 'system';
}

export function getCompanyId(request: NextRequest): string {
  // The company comes from the verified tenant token and nowhere else: not a
  // query parameter, not a request body, not a header the client controls.
  return getAuthContext(request).companyId;
}
