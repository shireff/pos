import * as path from 'path';
import { Db } from 'mongodb';
import {
  BackupGeneration,
  BackupKeyProvider,
  EnvFileSecretStore,
  RollingBackupFile,
  RollingBackupHeader,
  RollingBackupInspection,
  RollingBackupTrigger,
} from '@packages/infrastructure-backup';
import {
  RollingBackupRun,
  RollingBackupRunLog,
  RollingBackupService,
  RollingBackupStore,
  RollingBackupStoreWrite,
} from '@packages/application-backup';
import { layoutFor, resolveDataRoot } from '@packages/infrastructure-desktop-provisioning/src/paths';
import { getMongoDb } from '../cloud-db';
import { MongoBackupDataSource } from './mongo-backup-data-source';
import { MongoBackupRestoreTarget } from './mongo-backup-restore-target';

/**
 * The rolling backup, wired for this deployment.
 *
 * One file per shop, replaced. It sits under the product's own backup folder,
 * next to the database, in a folder named after the company:
 *
 *     <backup root>/clients/<companyId>/shop-backup.posbak
 *
 * The company in the path is not decoration. The same code runs in two places:
 * a desktop install, where there is one company, and the server, where there are
 * many. One rule that is right in both is worth more than a shorter path on the
 * desktop, and it means the master panel reads exactly the file the client's own
 * screen reads.
 */
export const BACKUP_DIR_ENV = 'BACKUP_DIR';

export function rollingBackupRoot(): string {
  const configured = process.env[BACKUP_DIR_ENV]?.trim();
  if (configured) return path.resolve(configured);
  return layoutFor(resolveDataRoot()).backupDir;
}

/** The folder holding this company's single rolling file. */
export function rollingBackupFolder(companyId: string): string {
  return path.join(rollingBackupRoot(), 'clients', companyId);
}

/** The single rolling file for a company. */
export function rollingBackupFilePath(companyId: string): string {
  return path.join(rollingBackupFolder(companyId), 'shop-backup.posbak');
}

/**
 * The backup key: derived from a passphrase kept beside the database, never the
 * live database key, and never regenerated per process (a fresh random key each
 * boot would make every previous backup unreadable).
 */
let cachedKeyProvider: BackupKeyProvider | null = null;

export function rollingBackupKeyProvider(): BackupKeyProvider {
  if (!cachedKeyProvider) {
    const secretDir = process.env.BACKUP_KEY_DIR?.trim() || layoutFor(resolveDataRoot()).configDir;
    cachedKeyProvider = new BackupKeyProvider(new EnvFileSecretStore(secretDir));
  }
  return cachedKeyProvider;
}

/** The single file, addressed by company so one server can hold many clients. */
export class CompanyRollingBackupStore implements RollingBackupStore {
  public constructor(private readonly folderFor: (companyId: string) => string = rollingBackupFolder) {}

  public file(companyId: string): RollingBackupFile {
    return new RollingBackupFile(this.folderFor(companyId));
  }

  public async write(input: RollingBackupStoreWrite): Promise<RollingBackupHeader> {
    return this.file(input.companyId).write(input);
  }

  public async read(
    companyId: string,
    key: Buffer,
    generation: BackupGeneration = 'current',
  ): Promise<{ header: RollingBackupHeader; raw: Buffer }> {
    return this.file(companyId).read(key, generation);
  }

  public inspect(
    companyId: string,
    generation: BackupGeneration = 'current',
  ): RollingBackupInspection {
    return this.file(companyId).inspect(generation);
  }

  public clearLeftovers(companyId: string): void {
    this.file(companyId).clearLeftovers();
  }
}

interface StoredRun {
  _id: string;
  company_id: string;
  trigger: RollingBackupTrigger;
  started_at: Date;
  finished_at: Date;
  ok: boolean;
  size_bytes?: number;
  row_count?: number;
  checksum?: string;
  error?: string;
}

const RUNS_COLLECTION = 'backup_runs';
/** Runs kept per company. Enough to see a pattern of failures, not a growing log. */
const RUNS_KEPT = 50;

export class MongoRollingBackupRunLog implements RollingBackupRunLog {
  public constructor(private readonly db: Db) {}

  public async append(run: RollingBackupRun): Promise<void> {
    await this.db.collection<StoredRun>(RUNS_COLLECTION).insertOne({
      _id: run.id,
      company_id: run.companyId,
      trigger: run.trigger,
      started_at: new Date(run.startedAt),
      finished_at: new Date(run.finishedAt),
      ok: run.ok,
      size_bytes: run.sizeBytes,
      row_count: run.rowCount,
      checksum: run.checksum,
      error: run.error,
    });
    await this.trim(run.companyId);
  }

  public async recent(companyId: string, limit: number): Promise<RollingBackupRun[]> {
    const docs = await this.db
      .collection<StoredRun>(RUNS_COLLECTION)
      .find({ company_id: companyId })
      .sort({ finished_at: -1 })
      .limit(limit)
      .toArray();

    return docs.map((doc) => ({
      id: doc._id,
      companyId: doc.company_id,
      trigger: doc.trigger,
      startedAt: doc.started_at.toISOString(),
      finishedAt: doc.finished_at.toISOString(),
      ok: doc.ok,
      sizeBytes: doc.size_bytes,
      rowCount: doc.row_count,
      checksum: doc.checksum,
      error: doc.error,
    }));
  }

  private async trim(companyId: string): Promise<void> {
    const kept = await this.db
      .collection<StoredRun>(RUNS_COLLECTION)
      .find({ company_id: companyId })
      .sort({ finished_at: -1 })
      .skip(RUNS_KEPT)
      .project({ _id: 1 })
      .toArray();
    if (kept.length === 0) return;
    await this.db
      .collection(RUNS_COLLECTION)
      .deleteMany({ company_id: companyId, _id: { $in: kept.map((doc) => doc._id) } });
  }
}

export interface RollingBackupSettings {
  readonly dailyAt: string;
  readonly onSettingsChange: boolean;
  readonly onAppClose: boolean;
}

export const DEFAULT_ROLLING_SETTINGS: RollingBackupSettings = {
  dailyAt: '02:00',
  onSettingsChange: true,
  onAppClose: true,
};

interface StoredSettings {
  _id: string;
  company_id: string;
  daily_at: string;
  on_settings_change: boolean;
  on_app_close: boolean;
  updated_at: Date;
}

const SETTINGS_COLLECTION = 'backup_settings';

export class MongoRollingBackupSettings {
  public constructor(private readonly db: Db) {}

  public async load(companyId: string): Promise<RollingBackupSettings> {
    const doc = await this.db.collection<StoredSettings>(SETTINGS_COLLECTION).findOne({
      company_id: companyId,
    });
    if (!doc) return DEFAULT_ROLLING_SETTINGS;
    return {
      dailyAt: doc.daily_at || DEFAULT_ROLLING_SETTINGS.dailyAt,
      onSettingsChange: doc.on_settings_change !== false,
      onAppClose: doc.on_app_close !== false,
    };
  }

  public async save(
    companyId: string,
    patch: Partial<RollingBackupSettings>,
  ): Promise<RollingBackupSettings> {
    const current = await this.load(companyId);
    const next: RollingBackupSettings = {
      dailyAt: patch.dailyAt ?? current.dailyAt,
      onSettingsChange: patch.onSettingsChange ?? current.onSettingsChange,
      onAppClose: patch.onAppClose ?? current.onAppClose,
    };

    await this.db.collection<StoredSettings>(SETTINGS_COLLECTION).updateOne(
      { company_id: companyId },
      {
        $set: {
          company_id: companyId,
          daily_at: next.dailyAt,
          on_settings_change: next.onSettingsChange,
          on_app_close: next.onAppClose,
          updated_at: new Date(),
        },
      },
      { upsert: true },
    );

    return next;
  }
}

let cachedService: RollingBackupService | null = null;

/**
 * The process-wide service. It has to be process-wide: the single-flight rule
 * that stops two triggers writing the same file at once only works if every
 * route shares one instance.
 */
export function getRollingBackupService(db: Db): RollingBackupService {
  if (!cachedService) {
    cachedService = new RollingBackupService({
      store: new CompanyRollingBackupStore(),
      dataSource: new MongoBackupDataSource(db),
      restoreTarget: new MongoBackupRestoreTarget(db),
      keyProvider: rollingBackupKeyProvider(),
      log: new MongoRollingBackupRunLog(db),
      appVersion: process.env.npm_package_version,
    });
  }
  return cachedService;
}

/** Test seam: forget the cached service so a test can build its own. */
export function resetRollingBackupServiceForTests(): void {
  cachedService = null;
}

/**
 * A settings change is one of the three moments the shop's backup is refreshed.
 *
 * Called after a settings write succeeds, and deliberately not awaited: saving a
 * setting must not hang because the disk is busy. A failure is logged and shows
 * up in the run log, where the backup screen reads it.
 */
export async function triggerSettingsChangeBackup(companyId: string): Promise<void> {
  try {
    const db = await getMongoDb();
    const settings = await new MongoRollingBackupSettings(db).load(companyId);
    if (!settings.onSettingsChange) return;
    await getRollingBackupService(db).run(companyId, 'settings-change');
  } catch (error) {
    console.error('[backup] the settings-change backup did not run:', error);
  }
}
