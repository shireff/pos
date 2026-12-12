import { EJSON } from 'bson';

/**
 * BackupDataSource — pluggable source of company data for snapshots.
 *
 * Implementations (e.g. MongoDB) return a snapshot of company-owned documents.
 * Incremental backups capture only documents modified since the last backup
 * using the `updated_at` index.
 */
export interface BackupCollectionSnapshot {
  name: string;
  documents: Record<string, unknown>[];
}

export interface BackupDataSource {
  /** Lists the collections that hold company-scoped data. */
  listCompanyCollections(companyId: string): Promise<string[]>;
  /**
   * Returns a snapshot of company data.
   * @param full             — when true, capture everything; otherwise only
   *                           documents with updated_at >= sinceUpdatedAt.
   * @param sinceUpdatedAt   — ISO timestamp lower bound for incremental captures.
   */
  snapshot(
    companyId: string,
    opts: { full: boolean; sinceUpdatedAt?: string },
  ): Promise<BackupCollectionSnapshot[]>;
}

export interface IncrementalBackupResult {
  collections: BackupCollectionSnapshot[];
  type: 'full' | 'incremental';
}

/**
 * IncrementalBackupEngine decides whether a run is a full or incremental backup
 * and collects the appropriate documents via the BackupDataSource.
 *
 * Rule:
 *  - First run for a company (no prior manifest) → FULL backup.
 *  - Subsequent runs → INCREMENTAL, capturing docs with
 *    updated_at >= last backup timestamp.
 */
export class IncrementalBackupEngine {
  public constructor(private readonly source: BackupDataSource) {}

  public async collect(opts: {
    companyId: string;
    lastBackupAt?: string | null;
  }): Promise<IncrementalBackupResult> {
    const isFull = !opts.lastBackupAt;
    const collections = await this.source.snapshot(opts.companyId, {
      full: isFull,
      sinceUpdatedAt: isFull ? undefined : opts.lastBackupAt ?? undefined,
    });
    return { collections, type: isFull ? 'full' : 'incremental' };
  }
}

/**
 * The snapshot is written as canonical Extended JSON, not plain JSON.
 *
 * A backup has to give back what the database held. Plain JSON turned every
 * BSON value into text on the way out - a Date became an ISO string, an int32
 * became whatever JavaScript made of it - and a restore then handed those
 * strings to a collection whose schema validator expects a date, so the insert
 * was refused and the shop's data did not come back. Canonical EJSON carries
 * the type alongside the value - a long stays a long, an int32 stays an int32,
 * a date stays a date - so a document that was valid before the backup is still
 * valid after the restore.
 */
export function serializeSnapshot(collections: BackupCollectionSnapshot[]): Buffer {
  return Buffer.from(EJSON.stringify({ collections }, { relaxed: false }), 'utf8');
}

export function deserializeSnapshot(raw: Buffer): BackupCollectionSnapshot[] {
  // EJSON parses plain JSON too, so a backup written before this format still
  // reads (its dates arrive as the strings they were stored as, and a restore
  // into a validated collection will refuse them - re-take the backup).
  const parsed = EJSON.parse(raw.toString('utf8'), { relaxed: false }) as {
    collections: BackupCollectionSnapshot[];
  };
  return parsed.collections;
}
