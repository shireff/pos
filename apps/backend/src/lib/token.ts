import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import type { TokenIssuer } from '@packages/application-identity';

const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-secret-change-in-production-min-32-chars!!';

/**
 * Platform Admin is a separate authentication realm and must not share a
 * signing key with the tenant realm (Security.md §11.1): a key that can mint a
 * tenant token must never be able to mint an admin token, and vice versa.
 */
const PLATFORM_ADMIN_JWT_SECRET =
  process.env.PLATFORM_ADMIN_JWT_SECRET ?? 'dev-platform-admin-secret-change-in-prod';
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 min
const REFRESH_TOKEN_BYTES = 32;

/** The audience claim reserved for the Platform Admin realm (Security.md §11.1). */
const PLATFORM_ADMIN_AUDIENCE = 'platform-admin';

export interface TenantTokenPayload {
  userId: string;
  companyId: string;
  /**
   * The tenant the token was minted on. The token is only valid on that tenant's
   * link: the resolver compares this value against the link the request arrived on
   * and refuses a mismatch (tenant.ts). It is required, not optional — a token
   * without it cannot be checked against a link at all, so it is not a tenant
   * token.
   */
  tenantSlug: string;
  branchRoles: string[];
  branchId?: string;
  role?: string;
}

/**
 * Verifies a tenant access token and returns its payload, or null.
 *
 * A token is only a tenant token when its HS256 signature verifies against the
 * tenant signing key, it has not expired, and it does not carry the
 * platform-admin audience. Decoding a JWT without verifying it would let any
 * caller mint their own session (Security.md §2.3, §11.1).
 */
export function verifyTenantAccessToken(token: string): TenantTokenPayload | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as Record<
      string,
      unknown
    >;

    // Realm separation: a platform-admin token is never a tenant token.
    if (payload.aud === PLATFORM_ADMIN_AUDIENCE) return null;

    if (typeof payload.userId !== 'string' || typeof payload.companyId !== 'string') return null;
    if (typeof payload.tenantSlug !== 'string' || payload.tenantSlug.length === 0) return null;

    return {
      userId: payload.userId,
      companyId: payload.companyId,
      tenantSlug: payload.tenantSlug,
      branchRoles: Array.isArray(payload.branchRoles)
        ? payload.branchRoles.filter((code): code is string => typeof code === 'string')
        : [],
      branchId: typeof payload.branchId === 'string' ? payload.branchId : undefined,
      role: typeof payload.role === 'string' ? payload.role : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * True when the token is a well-formed, unexpired **tenant** token.
 *
 * Only used by the platform-admin gate to tell a cross-realm attempt apart from
 * a corrupt credential. It deliberately answers one narrow question and returns
 * nothing else: no tenant identity leaves this function, so a tenant token
 * presented to an admin route can never be promoted into an admin identity.
 */
export function isTenantRealmToken(token: string): boolean {
  return verifyTenantAccessToken(token) !== null;
}

/**
 * JwtTokenIssuer — production-ready TokenIssuer using jsonwebtoken + Node crypto.
 * ACCESS tokens: HS256 JWT signed with JWT_SECRET env var, 15-min TTL.
 * REFRESH tokens: 32-byte cryptographically random hex strings.
 * Token hashing: SHA-256 for safe storage of refresh tokens.
 */
export class JwtTokenIssuer implements TokenIssuer {
  public issueAccessToken(payload: {
    userId: string;
    companyId: string;
    tenantSlug: string;
    branchRoles: string[];
  }): string {
    return jwt.sign(payload, JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });
  }

  public issueRefreshToken(): string {
    return crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('hex');
  }

  public hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  public verifyAccessToken(
    token: string,
  ): { userId: string; companyId: string; tenantSlug: string; branchRoles: string[] } | null {
    return verifyTenantAccessToken(token);
  }
}

/**
 * Verifies a platform-admin access token and returns the acting admin, or null.
 *
 * Verifies the signature against the platform-admin signing key, the expiry,
 * and the audience claim. `aud` alone is not enough: it is a value any caller
 * can put in a token they signed with a key they hold (Security.md §11.1).
 */
export function verifyPlatformAdminToken(token: string): { adminId: string } | null {
  try {
    const payload = jwt.verify(token, PLATFORM_ADMIN_JWT_SECRET, {
      algorithms: ['HS256'],
    }) as Record<string, unknown>;

    if (payload.aud !== PLATFORM_ADMIN_AUDIENCE) return null;
    if (typeof payload.adminId !== 'string' || payload.adminId.length === 0) return null;

    return { adminId: payload.adminId };
  } catch {
    return null;
  }
}

/**
 * PlatformAdminTokenIssuer — issues realm-separated platform-admin tokens.
 * Signs with the platform-admin key and carries aud: 'platform-admin'.
 */
export class PlatformAdminTokenIssuer {
  public issueAdminAccessToken(payload: { adminId: string }): string {
    return jwt.sign({ ...payload, aud: PLATFORM_ADMIN_AUDIENCE }, PLATFORM_ADMIN_JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: 60 * 60,
    });
  }
}
