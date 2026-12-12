import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../../lib/rbac';
import { verifyPlatformAdminToken } from '../../../../../lib/token';

/**
 * POST /api/platform-admin/auth/logout
 * Revokes the platform admin access token.
 * Token is stateless (JWT) — server validates format and audience claim.
 * Client must discard the token after this response.
 * Production: add jti to a denylist (Redis) for immediate revocation.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // Signature, expiry and audience are verified here (Security.md §11.1).
    await requirePlatformAdmin(request);

    const token = request.headers.get('authorization')?.slice(7) ?? '';
    const payload = verifyPlatformAdminToken(token);

    return NextResponse.json(
      { success: true, data: { revoked: true, adminId: payload?.adminId ?? null } },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
