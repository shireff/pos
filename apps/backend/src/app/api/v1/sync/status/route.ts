import { getCompanyId } from '../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { getMongoDb } from '@packages/infrastructure-mongodb';
import {
  MongoOutboxRepository,
  MongoInboxRepository,
} from '@packages/infrastructure-sync';
import { assertSyncPermission } from '../../../../../lib/sync-permissions';
import { handleApiError } from '../../../../../lib/errors';

/**
 * GET /v1/sync/status — pending outbox count, last sync, transport type.
 *
 * The caller needs `sync.status.view`; every system role holds it, so the
 * terminal keeps its indicator. Failures answer through the shared error handler:
 * the route used to turn a missing or expired session into a 500 carrying the
 * raw error message, which told the till nothing and told an attacker where the
 * connection broke.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSyncPermission(request, 'sync.status.view');

    const db = await getMongoDb();
    const companyId = getCompanyId(request);
    const outbox = new MongoOutboxRepository(db);
    const inbox = new MongoInboxRepository(db);

    const pending = await outbox.countPending(companyId);
    const lastSyncedAt = await outbox.lastSyncedAt(companyId);
    const pendingInbox = (await inbox.getPending()).length;

    // Server-side we always relay over the cloud WebSocket/Realtime transport.
    const transportType = process.env.SUPABASE_URL ? 'supabase_realtime' : 'websocket';

    return NextResponse.json({
      success: true,
      data: {
        companyId,
        pendingOutbox: pending,
        pendingInbox,
        lastSyncedAt: lastSyncedAt ? lastSyncedAt.toISOString() : null,
        transportType,
        offline: false,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
