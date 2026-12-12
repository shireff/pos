import { NextRequest, NextResponse } from 'next/server';
import {
  REFRESH_DEVICE_REVOKED,
  REFRESH_TOKEN_INVALID,
  RefreshToken,
} from '@packages/application-identity';
import {
  DeviceRevokedError,
  handleApiError,
  UnauthorizedError,
  ValidationError,
} from '../../../../lib/errors';
import { MongoRefreshTokenRepository } from '../../../../lib/refresh-tokens';
import { MongoDeviceRepository } from '../../../../lib/device-repository';
import { JwtTokenIssuer } from '../../../../lib/token';

/**
 * POST /api/auth/refresh — exchanges a refresh token for a new access token.
 *
 * This is the only place a session can be extended, so it is where a revoked
 * device has to stop working (Security.md §6.1). The device the session was
 * opened on travels with the refresh record; if that device has since been
 * revoked, the session ends here instead of quietly renewing for another fifteen
 * minutes at a time.
 *
 * Every failure answers the same 401 shape. An unknown token, a rotated one and a
 * revoked device are all "you cannot refresh"; only the revoked-device case names
 * itself, because the person holding that terminal needs to know to sign in
 * again.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json().catch(() => ({}));
    const refreshToken = (body as { refreshToken?: unknown } | null)?.refreshToken;

    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw new ValidationError('refreshToken is required');
    }

    const result = await new RefreshToken(
      new MongoRefreshTokenRepository(),
      new JwtTokenIssuer(),
      new MongoDeviceRepository(),
    ).execute({ refreshToken });

    return NextResponse.json(
      {
        success: true,
        data: { accessToken: result.accessToken, refreshToken: result.refreshToken },
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof Error && error.message === REFRESH_DEVICE_REVOKED) {
      return handleApiError(new DeviceRevokedError(), request);
    }
    if (error instanceof Error && error.message === REFRESH_TOKEN_INVALID) {
      return handleApiError(new UnauthorizedError('Invalid refresh token'), request);
    }
    return handleApiError(error, request);
  }
}
