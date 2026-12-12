import { JwtTokenIssuer } from '../lib/token';

/**
 * Test helper: a real signed tenant access token.
 *
 * Route tests used to send an `x-user-permissions` header, which the backend no
 * longer honours — a header the client controls cannot authorize anything. These
 * helpers issue a token through the same issuer login uses, so a route test
 * authenticates exactly the way a real client does.
 */
const issuer = new JwtTokenIssuer();

export interface TenantTokenOptions {
  userId?: string;
  companyId?: string;
}

/** A signed tenant token carrying the given permission codes. */
export function tenantToken(permissions: string[], options: TenantTokenOptions = {}): string {
  return issuer.issueAccessToken({
    userId: options.userId ?? 'test-user-1',
    companyId: options.companyId ?? 'company-1',
    branchRoles: permissions,
  });
}

/** Request headers that authenticate as a tenant user holding these permissions. */
export function authHeaders(
  permissions: string[],
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${tenantToken(permissions)}`,
    ...extra,
  };
}
