import { recordAuditEntry } from '../../../../lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { MongoRefreshTokenRepository } from '../../../../lib/refresh-tokens';
import { JwtTokenIssuer } from '../../../../lib/token';

/**
 * POST /api/auth/logout — ends the session behind a refresh token.
 *
 * Logging out is idempotent and gives no answer about whether the token existed:
 * a caller who signs out twice, or presents a token from a device that was
 * already revoked, gets the same success. Telling them apart would turn this
 * route into a way to test whether a guessed token is live.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json().catch(() => ({}));
    const refreshToken = (body as { refreshToken?: unknown } | null)?.refreshToken;

    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw new ValidationError('refreshToken is required');
    }

    const tokenIssuer = new JwtTokenIssuer();
    await new MongoRefreshTokenRepository().revoke(tokenIssuer.hashToken(refreshToken));

    // The refresh token identifies the session, not the user, so the entry is
    // written only when the caller also presented a valid access token.
    await recordAuditEntry(request, {
      actionCode: 'user.logout',
      entityType: 'user',
      entityId: 'session',
      after: { refreshTokenRevoked: true },
    }).catch(() => undefined);

    return NextResponse.json({ success: true, data: { revoked: true } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
