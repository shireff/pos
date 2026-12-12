import { NextRequest, NextResponse } from 'next/server';
import { RevokeDevice } from '@packages/application-identity';
import { Device } from '@packages/domain-identity';
import { getMongoDb } from '../../../../../lib/cloud-db';
import { getCompanyId } from '../../../../../lib/auth';
import { assertSyncPermission } from '../../../../../lib/sync-permissions';
import { NotFoundError, handleApiError } from '../../../../../lib/errors';
import { recordAuditEntry } from '../../../../../lib/audit-log';

/**
 * POST /api/devices/:id/revoke — revokes a device (Security.md §6.1).
 *
 * A revoked device keeps working offline with its last-synced data, but can no
 * longer push or pull sync until it is registered again under valid credentials.
 * That is the deliberate trade-off in §6.1: revocation blocks sync, not the
 * shop's ability to trade.
 */
class MongoDeviceRepository {
  public async findById(id: string): Promise<Device | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('devices').findOne({ _id: id });
    if (!doc) return null;
    return Device.reconstitute({
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      deviceType: doc.device_type as 'desktop' | 'android',
      deviceFingerprint: doc.device_fingerprint,
      registeredAt: doc.registered_at.toISOString(),
      lastSeenAt: doc.last_seen_at.toISOString(),
      isRevoked: doc.is_revoked,
    });
  }

  public async findByFingerprint(fingerprint: string, companyId: string): Promise<Device | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<any>('devices')
      .findOne({ company_id: companyId, device_fingerprint: fingerprint });
    if (!doc) return null;
    return Device.reconstitute({
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      deviceType: doc.device_type as 'desktop' | 'android',
      deviceFingerprint: doc.device_fingerprint,
      registeredAt: doc.registered_at.toISOString(),
      lastSeenAt: doc.last_seen_at.toISOString(),
      isRevoked: doc.is_revoked,
    });
  }

  public async findByCompany(companyId: string): Promise<Device[]> {
    const db = await getMongoDb();
    const docs = await db.collection<any>('devices').find({ company_id: companyId }).toArray();
    return docs.map((doc: any) =>
      Device.reconstitute({
        id: doc._id.toString(),
        companyId: doc.company_id.toString(),
        deviceType: doc.device_type as 'desktop' | 'android',
        deviceFingerprint: doc.device_fingerprint,
        registeredAt: doc.registered_at.toISOString(),
        lastSeenAt: doc.last_seen_at.toISOString(),
        isRevoked: doc.is_revoked,
      }),
    );
  }

  public async save(device: Device): Promise<void> {
    const db = await getMongoDb();
    const snapshot = device as unknown as {
      id: string;
      companyId: string;
      deviceType: string;
      deviceFingerprint: string;
      registeredAt: string;
      lastSeenAt: string;
      isRevoked: boolean;
    };
    await db.collection<any>('devices').updateOne(
      { _id: snapshot.id },
      {
        $set: {
          company_id: snapshot.companyId,
          device_type: snapshot.deviceType,
          device_fingerprint: snapshot.deviceFingerprint,
          registered_at: new Date(snapshot.registeredAt),
          last_seen_at: new Date(snapshot.lastSeenAt),
          is_revoked: snapshot.isRevoked,
        },
      },
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSyncPermission(request, 'sync.device.revoke');

    const { id } = await context.params;
    const companyId = getCompanyId(request);
    const repo = new MongoDeviceRepository();

    // Company scope is checked before anything is changed. A device belonging to
    // another company answers 404, not 403, so this route does not confirm that
    // someone else's device id exists.
    const existing = await repo.findById(id);
    if (!existing || existing.companyId !== companyId) {
      throw new NotFoundError('device', id);
    }

    if (existing.isRevoked) {
      // Revoking twice is not an error and must not write a second entry.
      return NextResponse.json({
        success: true,
        data: { device: { id: existing.id, isRevoked: true }, alreadyRevoked: true },
      });
    }

    const result = await new RevokeDevice(repo).execute({ deviceId: id });

    await recordAuditEntry(request, {
      actionCode: 'device.revoked',
      entityType: 'device',
      entityId: result.device.id,
      before: { isRevoked: false, deviceType: existing.deviceType },
      after: { isRevoked: true },
    });

    return NextResponse.json({
      success: true,
      data: { device: { id: result.device.id, isRevoked: result.device.isRevoked } },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
