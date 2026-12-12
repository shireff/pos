import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../lib/rbac';
import { listClients } from '../../../../lib/platform-admin-services';

/**
 * GET /api/platform-admin/clients
 *
 * Every client, with its status and licence state, read from the client's own
 * rows on this request. Nothing is cached and there is no replica to fall out
 * of date.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);

    const search = request.nextUrl.searchParams.get('search') ?? undefined;
    const status = request.nextUrl.searchParams.get('status') ?? undefined;

    const clients = await listClients.execute({ search, status });

    return NextResponse.json({ success: true, data: { clients } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
