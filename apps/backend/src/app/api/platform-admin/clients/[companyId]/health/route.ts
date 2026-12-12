import { NextRequest, NextResponse } from 'next/server';
import { MongoOutboxRepository } from '@packages/infrastructure-sync';
import { NotFoundError, handleApiError } from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { getMongoDb } from '../../../../../../lib/cloud-db';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** These collections key on string ids, not ObjectId. */
interface Doc {
  _id: string;
  [key: string]: any;
}

/** A device seen this recently counts as reachable. */
const REACHABLE_WINDOW_MS = 15 * 60 * 1000;

/**
 * A client's health, read-only.
 *
 * GET is the only verb here: the console may see whether a client is
 * reachable, when it last synced and which version it runs, and nothing on this
 * path can touch a client's business data.
 *
 * `version` is reported as null with `versionSource: 'unreported'` because no
 * device row carries an application version today (`devices` has no such
 * field). Reporting "unknown" is the honest answer; inventing a version from a
 * build tag or a package manifest would show the owner a number that says
 * nothing about the client actually running it.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);

    const db = await getMongoDb();
    const company = await db.collection<Doc>('companies').findOne({ _id: companyId });
    if (!company) {
      return handleApiError(new NotFoundError('client', companyId), request);
    }

    const devices = await db
      .collection<Doc>('devices')
      .find({ company_id: companyId, is_revoked: { $ne: true } })
      .toArray();

    const lastSeen = devices.reduce<Date | null>((latest, device) => {
      const seen = device.last_seen_at instanceof Date ? device.last_seen_at : null;
      if (!seen) return latest;
      return !latest || seen > latest ? seen : latest;
    }, null);

    const outbox = new MongoOutboxRepository(db);
    const lastSyncedAt = await outbox.lastSyncedAt(companyId);

    const asOf = Date.now();
    const reachable = lastSeen !== null && asOf - lastSeen.getTime() <= REACHABLE_WINDOW_MS;

    return NextResponse.json(
      {
        success: true,
        data: {
          health: {
            reachable,
            reachableWindowMinutes: REACHABLE_WINDOW_MS / 60000,
            lastSeenAt: lastSeen ? lastSeen.toISOString() : null,
            lastSyncedAt: lastSyncedAt ? lastSyncedAt.toISOString() : null,
            version: null,
            versionSource: 'unreported',
            activeTerminals: devices.length,
            readOnly: true,
          },
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
