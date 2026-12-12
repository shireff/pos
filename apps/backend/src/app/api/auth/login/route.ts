import { recordAuditEntryFor } from '../../../../lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { AuthenticateUser } from '@packages/application-identity';
import { handleApiError, ValidationError, UnauthorizedError } from '../../../../lib/errors';
import { JwtTokenIssuer } from '../../../../lib/token';
import { ScryptPasswordHasher } from '../../../../lib/password';
import { MongoDeviceRepository } from '../../../../lib/device-repository';
import { MongoRefreshTokenRepository } from '../../../../lib/refresh-tokens';
import { MongoUserRepository } from '../../../../lib/user-repository';
import { resolvePermissionCodes } from '../../../../lib/user-permissions';

// ─── Route Handler ────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body = await request.json() as {
      email?: string;
      password?: string;
      companyId?: string;
      deviceFingerprint?: string;
      deviceType?: 'desktop' | 'android';
    };

    const { email, password, companyId, deviceFingerprint, deviceType } = body;

    if (!email || !password || !companyId || !deviceFingerprint || !deviceType) {
      throw new ValidationError('email, password, companyId, deviceFingerprint, and deviceType are required');
    }

    const result = await new AuthenticateUser(
      new MongoUserRepository(),
      new MongoDeviceRepository(),
      new ScryptPasswordHasher(),
      new JwtTokenIssuer(),
    ).execute({ email, password, companyId, deviceFingerprint, deviceType });

    // ── Resolve permissions from DB ───────────────────────────────────────────
    const permissionCodes = await resolvePermissionCodes(result.user.id, companyId);

    // ── Issue JWT with resolved permissions ───────────────────────────────────
    const tokenIssuer = new JwtTokenIssuer();
    const accessToken = tokenIssuer.issueAccessToken({
      userId: result.user.id,
      companyId: result.user.companyId,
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
          user: { id: result.user.id, companyId: result.user.companyId, name: result.user.name, email: result.user.email },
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
