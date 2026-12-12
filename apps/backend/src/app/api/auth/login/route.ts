import { recordAuditEntryFor } from '../../../../lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { AuthenticateUser } from '@packages/application-identity';
import {
  handleApiError,
  ValidationError,
  UnauthorizedError,
  TenantMismatchError,
} from '../../../../lib/errors';
import { JwtTokenIssuer } from '../../../../lib/token';
import { ScryptPasswordHasher } from '../../../../lib/password';
import { MongoDeviceRepository } from '../../../../lib/device-repository';
import { MongoRefreshTokenRepository } from '../../../../lib/refresh-tokens';
import { MongoUserRepository } from '../../../../lib/user-repository';
import { resolvePermissionCodes } from '../../../../lib/user-permissions';
import { requireTenant } from '../../../../lib/tenant';
import { resolvePrimaryBranch } from '../../../../lib/branch-context';

// ─── Route Handler ────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body = await request.json() as {
      email?: string;
      password?: string;
      companyId?: string;
      tenantSlug?: string;
      deviceFingerprint?: string;
      deviceType?: 'desktop' | 'android';
    };

    const { email, password, deviceFingerprint, deviceType } = body;

    if (!email || !password || !deviceFingerprint || !deviceType) {
      throw new ValidationError('email, password, deviceFingerprint, and deviceType are required');
    }

    // The tenant comes from the link the request arrived on — the client's own
    // subdomain, or the slug a licensed desktop/offline install was issued. It is
    // never taken from the body: a body field would let a caller choose which
    // tenant's users to authenticate against, which is the same hole that was
    // closed for companyId across the rest of the API.
    const tenant = await requireTenant(request);

    // A body that names a tenant is checked against the link rather than obeyed.
    // Silently ignoring it would let a misconfigured client keep working while
    // sending the wrong tenant forever; refusing it names the mistake.
    if (body.tenantSlug && body.tenantSlug.trim().toLowerCase() !== tenant.slug) {
      throw new TenantMismatchError(tenant.slug, body.tenantSlug);
    }
    if (body.companyId && body.companyId !== tenant.companyId) {
      throw new TenantMismatchError(tenant.slug, body.companyId);
    }

    const companyId = tenant.companyId;

    const result = await new AuthenticateUser(
      new MongoUserRepository(),
      new MongoDeviceRepository(),
      new ScryptPasswordHasher(),
      new JwtTokenIssuer(),
    ).execute({ email, password, companyId, tenantSlug: tenant.slug, deviceFingerprint, deviceType });

    // ── Resolve permissions from DB ───────────────────────────────────────────
    const permissionCodes = await resolvePermissionCodes(result.user.id, companyId);
    // Which branch this person works in, so the till can open a shift without
    // anyone typing a branch id into an unrelated settings screen.
    const branch = await resolvePrimaryBranch(result.user.id, companyId);

    // ── Issue JWT with resolved permissions ───────────────────────────────────
    const tokenIssuer = new JwtTokenIssuer();
    const accessToken = tokenIssuer.issueAccessToken({
      userId: result.user.id,
      companyId: result.user.companyId,
      tenantSlug: tenant.slug,
      branchRoles: permissionCodes,
    });

    // The refresh token is stored against the device it was issued on. That link
    // is what lets a revocation end this session at its next refresh instead of
    // waiting for the token to expire (Security.md §6.1). The token itself is
    // never stored, only its hash.
    await new MongoRefreshTokenRepository().save({
      tokenHash: tokenIssuer.hashToken(result.refreshToken),
      userId: result.user.id,
      companyId: result.user.companyId,
      tenantSlug: tenant.slug,
      branchRoles: permissionCodes,
      deviceId: result.device.id,
      issuedAt: new Date().toISOString(),
      revokedAt: null,
    });

    // Authentication events are audited with the identity that was just
    // established. The credential itself is never recorded (Security.md §5).
    await recordAuditEntryFor(
      {
        companyId: result.user.companyId,
        actorUserId: result.user.id,
        deviceId: deviceFingerprint,
      },
      {
        actionCode: 'user.login',
        entityType: 'user',
        entityId: result.user.id,
        after: { authMethod: 'online', deviceId: result.device.id },
      },
    );

    return NextResponse.json(
      {
        success: true,
        data: {
          accessToken,
          refreshToken: result.refreshToken,
          user: {
            id: result.user.id,
            companyId: result.user.companyId,
            tenantSlug: tenant.slug,
            name: result.user.name,
            email: result.user.email,
            branchId: branch?.branchId ?? null,
            branchName: branch?.branchName ?? null,
          },
          tenant: { slug: tenant.slug, link: tenant.link, name: tenant.name },
          device: { id: result.device.id, deviceFingerprint: result.device.deviceFingerprint, deviceType: result.device.deviceType },
        },
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'Invalid credentials') {
      // The user is not resolvable from a failed attempt, so the entry records
      // the event without inventing an identity or storing the credential.
      await recordAuditEntryFor(
        { companyId: 'unknown-company', actorUserId: 'unknown-user' },
        {
          actionCode: 'user.login_failed',
          entityType: 'user',
          entityId: 'unknown-user',
          after: { reason: 'invalid_credentials' },
        },
      ).catch(() => undefined);
      return handleApiError(new UnauthorizedError('Invalid credentials'), request);
    }
    return handleApiError(error, request);
  }
}
