import { getCompanyId } from '../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { getMongoDb } from '@packages/infrastructure-mongodb';
import { MongoConflictRepository } from '@packages/infrastructure-sync';
import { assertSyncPermission } from '../../../../../lib/sync-permissions';
import { handleApiError } from '../../../../../lib/errors';
import { SyncConflictsQuerySchema } from '../schemas';

/**
 * GET /v1/sync/conflicts — paginated unresolved conflicts.
 *
 * The list is the company's, from the verified token, and the caller needs
 * `sync.conflicts.view` for it: the payload carries both the local and the
 * remote value of every field in conflict, which is the shop's data, not a
 * status light. Failures go through the shared error handler so an unauthenticated
 * call answers 401 in the documented envelope instead of a 500 with the driver's
 * message in it.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSyncPermission(request, 'sync.conflicts.view');

    const db = await getMongoDb();
    const companyId = getCompanyId(request);
    const parsed = SyncConflictsQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams.entries()),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid query parameters' },
        { status: 400 },
      );
    }

    const repo = new MongoConflictRepository(db);
    const conflicts = await repo.findPendingPaginated(
      companyId,
      parsed.data.limit,
      parsed.data.offset,
    );

    return NextResponse.json({
      success: true,
       data: conflicts.map((c: { id: string; companyId: string; entityType: string; entityId: string; field: string; localValue: unknown; remoteValue: unknown; status: string; createdAt: string }) => ({
        id: c.id,
        companyId: c.companyId,
        entityType: c.entityType,
        entityId: c.entityId,
        field: c.field,
        localValue: c.localValue,
        remoteValue: c.remoteValue,
        status: c.status,
        createdAt: c.createdAt,
      })),
      pagination: { limit: parsed.data.limit, offset: parsed.data.offset },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
