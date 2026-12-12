import { recordAuditEntry } from '../../../../../../../lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { getMongoDb } from '@packages/infrastructure-mongodb';
import {
  MongoConflictRepository,
  MongoReplicaStore,
} from '@packages/infrastructure-sync';
import { ConflictResolutionService } from '@packages/application-sync';
import { getActorId, getCompanyId } from '../../../../../../../lib/auth';
import { assertSyncPermission } from '../../../../../../../lib/sync-permissions';
import { handleApiError, NotFoundError, ValidationError } from '../../../../../../../lib/errors';
import { ResolveConflictSchema } from '../../../schemas';

/**
 * POST /v1/sync/conflicts/:id/resolve
 * Body: { winner: 'local' | 'remote' | 'merge', resolvedValue?: unknown }
 * Resolves a conflict, records the resolution in the audit trail, and writes
 * the winning value back to the owning entity document.
 *
 * Two things this route used to get wrong, both fixed here:
 *
 *   - It ran no gate at all. Anyone who could reach the port could resolve a
 *     conflict, and resolving writes the winning value back into the replica, so
 *     an anonymous caller could change a shop's stock and price values by id.
 *     The catalogue has carried `sync.conflicts.resolve` for this action all
 *     along; the route now enforces it.
 *   - It took the acting user from an `x-actor-id` header, which the caller
 *     controls, so the audit trail named whoever the caller wanted. The actor is
 *     now the verified token's user.
 *
 * The conflict is also looked up before the service runs, so a conflict that
 * belongs to another company is a 404 here instead of a cross-tenant write.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSyncPermission(request, 'sync.conflicts.resolve');

    const { id } = await params;
    const companyId = getCompanyId(request);
    const actorId = getActorId(request);

    const body: unknown = await request.json().catch(() => null);
    const parsed = ResolveConflictSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError('Invalid body: winner must be local|remote|merge');
    }

    const db = await getMongoDb();
    const conflicts = new MongoConflictRepository(db);

    // A conflict belongs to a company. Without this check the id alone was the
    // whole credential: any tenant's conflict could be resolved by anyone.
    const conflict = await conflicts.findById(id);
    if (!conflict || conflict.companyId !== companyId) {
      throw new NotFoundError('sync conflict', id);
    }
    if (!conflict.isUnresolved) {
      throw new ValidationError(`Conflict ${id} is already resolved`);
    }

    const replica = new MongoReplicaStore(db);
    const service = new ConflictResolutionService({ conflicts, replica });

    const resolved = await service.resolve(
      id,
      parsed.data.winner,
      actorId,
      parsed.data.resolvedValue,
    );

    await recordAuditEntry(request, {
      actionCode: 'sync.conflict_resolved',
      entityType: 'sync_conflict',
      entityId: resolved.id,
      before: { status: 'unresolved' },
      after: { status: resolved.status, winner: parsed.data.winner },
    });

    return NextResponse.json({
      success: true,
      data: {
        id: resolved.id,
        status: resolved.status,
        field: resolved.field,
        auditTrail: resolved.auditTrail,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
