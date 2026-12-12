import { NextRequest, NextResponse } from 'next/server';
import {
  OfflinePinLogin,
  SetOfflinePin,
  PIN_DEVICE_NOT_REGISTERED,
  PIN_INVALID,
  PIN_INVALID_FORMAT,
  PIN_LOCKED,
  PIN_NOT_SET,
} from '@packages/application-identity';
import { recordAuditEntry, recordAuditEntryFor } from '../../../../lib/audit-log';
import { getAuthContext } from '../../../../lib/auth';
import {
  AccountLockedError,
  DeviceNotRegisteredError,
  OfflinePinNotSetError,
  UnauthorizedError,
  ValidationError,
  handleApiError,
} from '../../../../lib/errors';
import { MongoUserRepository } from '../../../../lib/user-repository';
import { MongoDeviceRepository } from '../../../../lib/device-repository';
import { MongoRefreshTokenRepository } from '../../../../lib/refresh-tokens';
import { resolvePermissionCodes } from '../../../../lib/user-permissions';
import { ScryptPasswordHasher } from '../../../../lib/password';
import { JwtTokenIssuer } from '../../../../lib/token';
import { requireTenantSlug } from '../../../../lib/tenant';

/**
 * Offline PIN sign-in and PIN management (Security.md §2.2, API.md §2.1).
 *
 * A cashier on a till with no network signs in with a PIN and keeps selling. The
 * PIN is compared against a scrypt hash on the user record and never stored in
 * the clear; failed attempts are counted on that record, so the lockout survives a
 * restart; and the token this route returns is signed exactly like an online
 * login's, because an offline session is still a session.
 *
 * This route is reached over the device's own loopback/LAN surface; the offline
 * guarantee is that it needs no server-side validation beyond the local database.
 */

/** Maps a use-case failure to the error the API contract names for it. */
function toApiError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  switch (error.message) {
    case PIN_LOCKED:
      return new AccountLockedError();
    case PIN_NOT_SET:
      return new OfflinePinNotSetError();
    case PIN_DEVICE_NOT_REGISTERED:
      return new DeviceNotRegisteredError();
    case PIN_INVALID_FORMAT:
      return new ValidationError(PIN_INVALID_FORMAT);
    case PIN_INVALID:
      return new UnauthorizedError('Invalid PIN');
    default:
      return error;
  }
}

/** POST /api/auth/pin — offline PIN login (no network required after initial setup) */
export async function POST(request: NextRequest): Promise<NextResponse> {
  // Kept outside the try so a failed attempt can be attributed without reading
  // the request body a second time (a body can only be read once).
  let attempted: { userId?: string; companyId?: string } = {};

  try {
    const body = (await request.json()) as {
      userId?: string;
      companyId?: string;
      pin?: string;
      deviceFingerprint?: string;
      deviceType?: 'desktop' | 'android';
    };
    attempted = { userId: body.userId, companyId: body.companyId };

    if (
      !body.userId ||
      !body.companyId ||
      !body.pin ||
      !body.deviceFingerprint ||
      !body.deviceType
    ) {
      throw new ValidationError(
        'userId, companyId, pin, deviceFingerprint, and deviceType are required',
      );
    }

    // Resolved before the PIN is checked so the issued access token carries the
    // same authority an online login would give this user. A wrong PIN still
    // answers with a 401 and reveals nothing.
    const branchRoles = await resolvePermissionCodes(body.userId, body.companyId);

    // The install is licensed for one tenant and its link names it; a PIN sign-in
    // is offline, but it still belongs to exactly one client.
    const tenantSlug = requireTenantSlug(request).value;

    const result = await new OfflinePinLogin(
      new MongoUserRepository(),
      new MongoDeviceRepository(),
      new ScryptPasswordHasher(),
      new JwtTokenIssuer(),
    ).execute({
      companyId: body.companyId,
      tenantSlug,
      userId: body.userId,
      pin: body.pin,
      deviceFingerprint: body.deviceFingerprint,
      deviceType: body.deviceType,
      branchRoles,
    });

    // The offline session gets a refresh token like any other session, bound to
    // the device it was opened on, so a revoked device cannot extend it later.
    const tokenIssuer = new JwtTokenIssuer();
    await new MongoRefreshTokenRepository().save({
      tokenHash: tokenIssuer.hashToken(result.refreshToken),
      userId: result.user.id,
      companyId: result.user.companyId,
      tenantSlug,
      branchRoles,
      deviceId: result.device.id,
      issuedAt: new Date().toISOString(),
      revokedAt: null,
    });

    // The PIN is never recorded, only that an offline sign-in happened and by whom.
    await recordAuditEntryFor(
      {
        companyId: result.user.companyId,
        actorUserId: result.user.id,
        deviceId: result.device.deviceFingerprint,
      },
      {
        actionCode: 'user.login',
        entityType: 'user',
        entityId: result.user.id,
        after: { authMethod: 'offline_pin', deviceId: result.device.id },
      },
    );

    return NextResponse.json(
      {
        success: true,
        data: {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          user: {
            id: result.user.id,
            companyId: result.user.companyId,
            name: result.user.name,
            email: result.user.email,
          },
          device: {
            id: result.device.id,
            deviceFingerprint: result.device.deviceFingerprint,
            deviceType: result.device.deviceType,
          },
          isOffline: true,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    const mapped = toApiError(error);

    // A failed PIN attempt is an event in its own right (§5). The reason is
    // recorded, the PIN is not, and no identity is invented for a user id that
    // did not resolve.
    if (mapped instanceof UnauthorizedError || mapped instanceof AccountLockedError) {
      const userId = attempted.userId ?? 'unknown-user';
      const companyId = attempted.companyId ?? 'unknown-company';
      await recordAuditEntryFor(
        { companyId, actorUserId: userId },
        {
          actionCode: 'user.login_failed',
          entityType: 'user',
          entityId: userId,
          after: {
            authMethod: 'offline_pin',
            reason: mapped instanceof AccountLockedError ? 'account_locked' : 'invalid_pin',
          },
        },
      ).catch(() => undefined);
    }

    return handleApiError(mapped, request);
  }
}

/** PUT /api/auth/pin — sets or changes the signed-in user's offline PIN */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = getAuthContext(request);
    const body = (await request.json()) as { pin?: string };

    if (!body.pin) {
      throw new ValidationError('pin is required');
    }

    await new SetOfflinePin(new MongoUserRepository(), new ScryptPasswordHasher()).execute({
      companyId: auth.companyId,
      userId: auth.userId,
      pin: body.pin,
    });

    await recordAuditEntry(request, {
      actionCode: 'user.pin_changed',
      entityType: 'user',
      entityId: auth.userId,
      after: { authMethod: 'offline_pin' },
    });

    return NextResponse.json({ success: true, data: { updated: true } }, { status: 200 });
  } catch (error) {
    return handleApiError(toApiError(error), request);
  }
}
