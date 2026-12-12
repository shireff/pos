import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../../lib/rbac';
import { getClient } from '../../../../../lib/platform-admin-services';
import { ClientNotFoundError } from '@packages/application-platform-admin';
import { NotFoundError } from '../../../../../lib/errors';

/** GET /api/platform-admin/clients/{companyId} — one client, read live. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdmin(request);
    const client = await getClient.execute(companyId);
    return NextResponse.json({ success: true, data: { client } }, { status: 200 });
  } catch (error) {
    if (error instanceof ClientNotFoundError) {
      return handleApiError(new NotFoundError('client', companyId), request);
    }
    return handleApiError(error, request);
  }
}
