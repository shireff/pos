import { Int32 } from 'mongodb';
import { License, type LiveTrial, type StoredLicenseStatus } from '@packages/domain-billing';
import type {
  CompanyProfile,
  CompanyProfileReader,
  LicenseListFilter,
  LicenseRepository,
  PosTerminalRegistry,
  TrialReader,
} from '@packages/application-billing';
import { getMongoDb } from './cloud-db';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Doc = any;

/**
 * The licenses collection, read and written through the aggregate so no caller
 * writes a status column by hand (State_Machines.md governing rule).
 *
 * `status` is stored as `pending | active | suspended | revoked`. `expired` is
 * never stored: `License.statusAt()` derives it from `valid_to`, so a license
 * expires on time whether or not anything ran.
 */
export class MongoLicenseRepository implements LicenseRepository {
  public async findById(id: string): Promise<License | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>('licenses').findOne({ _id: id });
    return doc ? reconstitute(doc) : null;
  }

  public async findByNumber(licenseNumber: string): Promise<License | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>('licenses').findOne({ license_number: licenseNumber });
    return doc ? reconstitute(doc) : null;
  }

  public async findByCompany(companyId: string): Promise<License[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<Doc>('licenses')
      .find({ company_id: companyId })
      .sort({ created_at: -1 })
      .toArray();
    return docs.map(reconstitute);
  }

  public async findActiveByCompany(companyId: string): Promise<License | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<Doc>('licenses')
      .findOne({ company_id: companyId, status: 'active' }, { sort: { created_at: -1 } });
    return doc ? reconstitute(doc) : null;
  }

  public async findPendingByCompany(companyId: string): Promise<License | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<Doc>('licenses')
      .findOne({ company_id: companyId, status: 'pending' }, { sort: { created_at: -1 } });
    return doc ? reconstitute(doc) : null;
  }

  public async list(filter: LicenseListFilter = {}): Promise<License[]> {
    const db = await getMongoDb();
    const query: Doc = {};
    if (filter.companyId) query.company_id = filter.companyId;
    if (filter.status && filter.status !== 'expired') query.status = filter.status;

    const docs = await db.collection<Doc>('licenses').find(query).sort({ created_at: -1 }).toArray();
    const licenses = docs.map(reconstitute);

    // `expired` only exists as a derived status, so it is filtered after the read.
    return filter.status ? licenses.filter((license) => license.statusAt() === filter.status) : licenses;
  }

  public async save(license: License): Promise<void> {
    const db = await getMongoDb();
    const props = license.toProps();
    await db.collection<Doc>('licenses').updateOne({ _id: props.id }, buildWrite(props), { upsert: true });
  }

  /**
   * The conditional write an approval depends on: the update carries the status
   * the caller read, so a second approval of the same row matches nothing and is
   * reported as a conflict instead of overwriting the first one.
   */
  public async recordDelivery(
    licenseId: string,
    delivery: { at: string; fingerprint: string; deviceId: string | null },
  ): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>('licenses').updateOne(
      { _id: licenseId },
      {
        $set: {
          last_delivered_at: new Date(delivery.at),
          last_delivered_fingerprint: delivery.fingerprint,
          last_delivered_device_id: delivery.deviceId,
        },
      },
    );
  }

  public async saveIfStatus(license: License, expectedStatus: StoredLicenseStatus): Promise<boolean> {
    const db = await getMongoDb();
    const props = license.toProps();
    const result = await db
      .collection<Doc>('licenses')
      .updateOne({ _id: props.id, status: expectedStatus }, buildWrite(props));
    return result.matchedCount > 0;
  }
}

/** The document update shared by save and the conditional write. */
function buildWrite(props: ReturnType<License['toProps']>): {
  $set: Record<string, unknown>;
  $setOnInsert: Record<string, unknown>;
} {
  return {
      $set: {
          company_id: props.companyId,
          license_number: props.licenseNumber,
          issued_by: props.issuedBy,
          issued_at: new Date(props.issuedAt),
          valid_from: new Date(props.validFrom),
          valid_to: new Date(props.validTo),
          status: props.status,
          license_name: props.licenseName,
          points_of_sale_limit: new Int32(props.pointsOfSaleLimit),
          allow_multiple_pos: props.allowMultiplePos,
          approved_at: props.approvedAt ? new Date(props.approvedAt) : null,
          approved_by: props.approvedBy,
          notes: props.notes,
          updated_at: new Date(props.updatedAt),
          last_delivered_at: props.lastDeliveredAt ? new Date(props.lastDeliveredAt) : null,
          last_delivered_fingerprint: props.lastDeliveredFingerprint,
          last_delivered_device_id: props.lastDeliveredDeviceId,
      },
      $setOnInsert: { created_at: new Date(props.createdAt) },
  };
}

/** The company record a license is built from: its name is the proposed default. */
export class MongoCompanyProfileReader implements CompanyProfileReader {
  public async getCompany(companyId: string): Promise<CompanyProfile | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<Doc>('companies')
      .findOne({ _id: companyId, is_deleted: { $ne: true } });
    if (!doc) return null;
    return { id: String(doc._id), name: String(doc.name ?? '') };
  }
}

/**
 * POS terminals as the license limit counts them: registered devices that have
 * not been revoked. The device row is what a terminal is, so there is no second
 * list to keep in step.
 */
export class MongoPosTerminalRegistry implements PosTerminalRegistry {
  public async countActiveTerminals(companyId: string): Promise<number> {
    const db = await getMongoDb();
    return db
      .collection<Doc>('devices')
      .countDocuments({ company_id: companyId, is_revoked: { $ne: true } });
  }

  public async hasTerminal(companyId: string, deviceFingerprint: string): Promise<boolean> {
    const db = await getMongoDb();
    const doc = await db
      .collection<Doc>('devices')
      .findOne({ company_id: companyId, device_fingerprint: deviceFingerprint }, { projection: { _id: 1 } });
    return doc !== null;
  }
}

export function reconstitute(doc: Doc): License {
  return License.reconstitute({
    id: String(doc._id),
    companyId: String(doc.company_id),
    licenseNumber: String(doc.license_number),
    issuedBy: String(doc.issued_by),
    issuedAt: toIso(doc.issued_at),
    validFrom: toIso(doc.valid_from),
    validTo: toIso(doc.valid_to),
    status: doc.status as StoredLicenseStatus,
    licenseName: doc.license_name ?? null,
    pointsOfSaleLimit: Number(doc.points_of_sale_limit),
    allowMultiplePos: Boolean(doc.allow_multiple_pos),
    approvedAt: doc.approved_at ? toIso(doc.approved_at) : null,
    approvedBy: doc.approved_by ?? null,
    notes: doc.notes ?? null,
    createdAt: toIso(doc.created_at),
    updatedAt: toIso(doc.updated_at),
    lastDeliveredAt: doc.last_delivered_at ? toIso(doc.last_delivered_at) : null,
    lastDeliveredFingerprint: doc.last_delivered_fingerprint ?? null,
    lastDeliveredDeviceId: doc.last_delivered_device_id ?? null,
  });
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

/**
 * The client's trial, as the selling gate sees it.
 *
 * A client the master creates starts on a trial, and a client that cannot sell on
 * its first day is not a trial. The trial lives in the tenant's own subscriptions
 * row; this reads it and answers the one question the gate asks: is it still
 * running, and how many tills does it allow.
 */
export class MongoTrialReader implements TrialReader {
  public async findLiveTrial(companyId: string, asOf: Date): Promise<LiveTrial | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<Record<string, unknown>>('subscriptions')
      .findOne({ company_id: companyId });

    if (!doc) return null;
    if (doc.status !== 'trialing') return null;

    const endsAt = doc.trial_ends_at instanceof Date ? doc.trial_ends_at : null;
    if (endsAt && endsAt.getTime() <= asOf.getTime()) return null;

    // A trial is one till unless the platform says otherwise: the limit is the
    // point of the paid tiers, and a trial that allowed a whole chain would not be
    // a trial either.
    const limit = Number(doc.point_of_sale_limit ?? doc.points_of_sale_limit ?? 1);
    return { endsAt, pointsOfSaleLimit: Number.isFinite(limit) && limit > 0 ? limit : 1 };
  }
}
