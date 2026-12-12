import { NextRequest } from 'next/server';
import { UnauthorizedError } from './errors';
import { t } from './i18n';
import { verifyTenantAccessToken } from './token';
import { assertTenantMatchesLink } from './tenant';

export interface AuthContext {
  userId: string;
  companyId: string;
  /** The tenant the token was minted on. */
  tenantSlug: string;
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

  // The link decides which client this request is for. A token minted on another
  // client's link is refused here, before any handler reads the company id.
  assertTenantMatchesLink(request, payload.tenantSlug);

  return {
    userId: payload.userId,
    companyId: payload.companyId,
    tenantSlug: payload.tenantSlug,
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

/** The tenant this request is for, as the token was minted for it. */
export function getTenantSlug(request: NextRequest): string {
  return getAuthContext(request).tenantSlug;
}

/** The acting user. Never from a header or a body field. */
export function getActorId(request: NextRequest): string {
  return getAuthContext(request).userId;
}
