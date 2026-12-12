import { NextRequest } from 'next/server';
import { UnauthorizedError } from './errors';
import { t } from './i18n';
import { verifyTenantAccessToken } from './token';

export interface AuthContext {
  userId: string;
  companyId: string;
  branchRoles: string[];
}

export function getAuthContext(request: NextRequest): AuthContext {
  const authHeader = request.headers.get('authorization');
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1];

  if (!token) {
    throw new UnauthorizedError(t('auth.missingToken', undefined, request));
  }

  // Signature, expiry and audience are all verified here. Decoding the payload
  // without verifying it would accept any token a caller can write by hand.
  const payload = verifyTenantAccessToken(token);
  if (!payload) {
    throw new UnauthorizedError(t('auth.invalidToken', undefined, request));
  }

  return {
    userId: payload.userId,
    companyId: payload.companyId,
    branchRoles: payload.branchRoles,
  };
}

/**
 * The company the caller is acting for. Always from the verified token: a
 * company id taken from a query parameter, a body field or a header lets any
 * caller read or write another tenant's data.
 */
export function getCompanyId(request: NextRequest): string {
  return getAuthContext(request).companyId;
}

/** The acting user. Never from a header or a body field. */
export function getActorId(request: NextRequest): string {
  return getAuthContext(request).userId;
}
