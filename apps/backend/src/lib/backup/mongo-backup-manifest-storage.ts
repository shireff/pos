import { Db, Int32 } from 'mongodb';
import {
  BackupManifest,
  BackupManifestStorage,
  BackupType,
  BackupSource,
} from '@packages/infrastructure-backup';

interface StoredManifest {
  _id: string;
  company_id: string;
  created_at: Date;
  type: BackupType;
  collections: { name: string; rowCount: Int32 | number }[];
  checksum: string;
  encryption_key_id: string;
  size: Int32 | number;
  source: BackupSource;
  remote_key?: string;
  verified: boolean;
  deleted?: boolean;
  deleted_at?: Date;
}

function toStored(m: BackupManifest): StoredManifest {
  return {
    _id: m.id,
    company_id: m.companyId,
    created_at: new Date(m.createdAt),
    type: m.type,
    // The manifest schema types each collection's row count as int32: a JS number
    // arrives as a double and the insert is refused, which is why no backup could
    // be recorded at all. The size below has the same rule.
    collections: m.collections.map((c) => ({ name: c.name, rowCount: new Int32(c.rowCount) })),
    checksum: m.checksum,
    encryption_key_id: m.encryptionKeyId,
    size: new Int32(m.size),
    source: m.source,
    // Optional in the schema and absent when there is nothing to say: a null is not
    // a string, and the validator refuses the document rather than the field.
    ...(m.remoteKey ? { remote_key: m.remoteKey } : {}),
    verified: m.verified,
    ...(m.deleted === undefined ? {} : { deleted: m.deleted }),
    ...(m.deletedAt ? { deleted_at: new Date(m.deletedAt) } : {}),
  };
}

function fromStored(d: StoredManifest): BackupManifest {
  return {
    id: d._id,
    companyId: d.company_id,
    createdAt: d.created_at.toISOString(),
    type: d.type,
    // Stored as int32 for the validator; read back as a plain number.
    collections: d.collections.map((c) => ({ name: c.name, rowCount: Number(c.rowCount) })),
    checksum: d.checksum,
    encryptionKeyId: d.encryption_key_id,
    size: Number(d.size),
    source: d.source,
    remoteKey: d.remote_key ?? undefined,
    verified: d.verified,
    deleted: d.deleted ?? false,
    deletedAt: d.deleted_at ? d.deleted_at.toISOString() : undefined,
  };
}

/**
 * MongoBackupManifestStorage — persists backup manifests in `_backup_manifests`.
 * Each device keeps its own history (manifests are not synced across devices).
 */
export class MongoBackupManifestStorage implements BackupManifestStorage {
  public constructor(private readonly db: Db) {}

  private coll() {
    return this.db.collection<StoredManifest>('_backup_manifests');
  }

  public async save(manifest: BackupManifest): Promise<void> {
    await this.coll().insertOne(toStored(manifest));
  }

  public async update(id: string, patch: Partial<BackupManifest>): Promise<void> {
    const set: Partial<StoredManifest> = {};
    if (patch.companyId !== undefined) set.company_id = patch.companyId;
    if (patch.createdAt !== undefined) set.created_at = new Date(patch.createdAt);
    if (patch.type !== undefined) set.type = patch.type;
    if (patch.collections !== undefined) {
      set.collections = patch.collections.map((c) => ({
        name: c.name,
        rowCount: new Int32(c.rowCount),
      }));
    }
    if (patch.checksum !== undefined) set.checksum = patch.checksum;
    if (patch.encryptionKeyId !== undefined) set.encryption_key_id = patch.encryptionKeyId;
    if (patch.size !== undefined) set.size = patch.size;
    if (patch.source !== undefined) set.source = patch.source;
    if (patch.remoteKey !== undefined) set.remote_key = patch.remoteKey;
    if (patch.verified !== undefined) set.verified = patch.verified;
    if (patch.deleted !== undefined) set.deleted = patch.deleted;
    if (patch.deletedAt !== undefined) set.deleted_at = new Date(patch.deletedAt);
    await this.coll().updateOne({ _id: id }, { $set: set });
  }

  public async findById(id: string): Promise<BackupManifest | null> {
    const doc = await this.coll().findOne({ _id: id });
    return doc ? fromStored(doc) : null;
  }

  public async findByCompany(
    companyId: string,
    opts?: { includeDeleted?: boolean },
  ): Promise<BackupManifest[]> {
    const query: Record<string, unknown> = { company_id: companyId };
    if (!opts?.includeDeleted) query.deleted = { $ne: true };
    const docs = await this.coll().find(query).sort({ created_at: -1 }).toArray();
    return docs.map(fromStored);
  }

  public async findLatest(companyId: string): Promise<BackupManifest | null> {
    const doc = await this.coll()
      .find({ company_id: companyId, deleted: { $ne: true } })
      .sort({ created_at: -1 })
      .limit(1)
      .toArray();
    return doc[0] ? fromStored(doc[0]) : null;
  }

  public async findByTimestamp(companyId: string, iso: string): Promise<BackupManifest | null> {
    const doc = await this.coll().findOne({
      company_id: companyId,
      created_at: new Date(iso),
      deleted: { $ne: true },
    });
    return doc ? fromStored(doc) : null;
  }
}
