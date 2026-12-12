import { Device } from '@packages/domain-identity';
import type { DeviceRepository } from '@packages/application-identity';
import { getMongoDb } from './cloud-db';

/**
 * The one Mongo implementation of the identity DeviceRepository.
 *
 * It lived as a copy inside each route that needed a device, which is how two
 * copies quietly disagree later. The semantics that matter are here in one place:
 *
 *  - findById returns a revoked device. The refresh path has to see the
 *    revocation to refuse it, so this lookup must not filter it out.
 *  - findByFingerprint hides revoked devices. A terminal that was revoked and
 *    then signs in again is registered as a new device, with a new session,
 *    rather than resurrecting the record an admin revoked.
 */
interface DeviceDoc {
  _id: string;
  company_id: string;
  device_type: 'desktop' | 'android';
  device_fingerprint: string;
  registered_at: Date;
  last_seen_at: Date;
  is_revoked: boolean;
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function mapDoc(doc: DeviceDoc): Device {
  return Device.reconstitute({
    id: String(doc._id),
    companyId: String(doc.company_id),
    deviceType: doc.device_type,
    deviceFingerprint: String(doc.device_fingerprint),
    registeredAt: toIso(doc.registered_at),
    lastSeenAt: toIso(doc.last_seen_at),
    isRevoked: Boolean(doc.is_revoked ?? false),
  });
}

export class MongoDeviceRepository implements DeviceRepository {
  public async findById(id: string): Promise<Device | null> {
    const db = await getMongoDb();
    const doc = await db.collection<DeviceDoc>('devices').findOne({ _id: id });
    return doc ? mapDoc(doc) : null;
  }

  public async findByFingerprint(fingerprint: string, companyId: string): Promise<Device | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<DeviceDoc>('devices')
      .findOne({ device_fingerprint: fingerprint, company_id: companyId, is_revoked: { $ne: true } });
    return doc ? mapDoc(doc) : null;
  }

  public async findByCompany(companyId: string): Promise<Device[]> {
    const db = await getMongoDb();
    const docs = await db.collection<DeviceDoc>('devices').find({ company_id: companyId }).toArray();
    return docs.map(mapDoc);
  }

  public async save(device: Device): Promise<void> {
    const db = await getMongoDb();
    await db.collection<DeviceDoc>('devices').updateOne(
      { _id: device.id },
      {
        $set: {
          company_id: device.companyId,
          device_type: device.deviceType,
          device_fingerprint: device.deviceFingerprint,
          registered_at: new Date(device.registeredAt),
          last_seen_at: new Date(device.lastSeenAt),
          is_revoked: device.isRevoked,
        },
        $setOnInsert: { _id: device.id },
      },
      { upsert: true },
    );
  }
}
