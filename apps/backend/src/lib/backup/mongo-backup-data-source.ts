import { Db } from 'mongodb';
import { BackupCollectionSnapshot, BackupDataSource } from '@packages/infrastructure-backup';

/**
 * System/identity/subscription/bookkeeping collections excluded from backup
 * and restore. Backing these up would risk lock/security state leakage.
 */
const EXCLUDED_COLLECTIONS = new Set<string>([
  '_migrations',
  '_backup_manifests',
  '_backup_queue',
  'subscriptions',
  'sessions',
  'outbox',
  'encryption',
  '__keyVault',
  'roles',
  'permissions',
  'role_permissions',
  'user_branch_roles',
  'users',
  'devices',
  'platform_admin_accounts',
  'platform_admin_audit',
]);

function isExcluded(name: string): boolean {
  if (name.startsWith('_')) return true;
  if (name.startsWith('platform_admin_')) return true;
  return EXCLUDED_COLLECTIONS.has(name);
}

/**
 * MongoBackupDataSource — snapshots company-scoped collections. Incremental
 * runs capture only documents with updated_at >= sinceUpdatedAt (updatedAt
 * index).
 */
export class MongoBackupDataSource implements BackupDataSource {
  public constructor(private readonly db: Db) {}

  public async listCompanyCollections(companyId: string): Promise<string[]> {
    const names = (await this.db.listCollections({}, { nameOnly: true }).toArray()).map(
      (c) => c.name,
    );
    const result: string[] = [];
    for (const name of names) {
      if (isExcluded(name)) continue;
      const doc = await this.db.collection(name).findOne({ company_id: companyId });
      if (doc) result.push(name);
    }
    return result;
  }

  public async snapshot(
    companyId: string,
    opts: { full: boolean; sinceUpdatedAt?: string },
  ): Promise<BackupCollectionSnapshot[]> {
    const collections = await this.listCompanyCollections(companyId);
    const out: BackupCollectionSnapshot[] = [];

    for (const name of collections) {
      const query: Record<string, unknown> = { company_id: companyId };
      if (!opts.full && opts.sinceUpdatedAt) {
        query.updated_at = { $gte: new Date(opts.sinceUpdatedAt) };
      }
      // promoteValues:false hands back the stored BSON types instead of
      // JavaScript numbers, so a long stays a long and a double stays a double
      // on the way into the snapshot (a promoted long came back as an int and
      // the restore's schema validator refused it).
      const docs = await this.db.collection(name).find(query, { promoteValues: false }).toArray();
      out.push({
        name,
        // Documents go to the snapshot as the database holds them; the
        // serializer keeps their BSON types (see serializeSnapshot).
        documents: docs as Record<string, unknown>[],
      });
    }

    return out;
  }
}
