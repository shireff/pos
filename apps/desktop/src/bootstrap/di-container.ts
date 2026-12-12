import { MongoConnection } from '@packages/infrastructure-mongodb/src/mongo-connection';
import { MigrationRunner } from '@packages/infrastructure-mongodb/src/migration-runner';
import { LocalDiskAdapter } from '@packages/infrastructure-backup/src/local-disk.adapter';
import {
  BackupQueue,
  InMemoryBackupQueueStorage,
} from '@packages/infrastructure-backup/src/backup-queue';
import { BackupScheduler } from '@packages/infrastructure-backup/src/backup-scheduler';
import { createSupabaseStorageAdapterFromEnv } from '@packages/infrastructure-backup/src/supabase-storage.config';
import type { SupabaseStorageAdapter } from '@packages/infrastructure-backup/src/supabase-storage.adapter';
import { resolveBackupDir, resolveMigrationsDir } from '@packages/infrastructure-desktop-provisioning/src/runtime-paths';
import { logger } from '@packages/shared-kernel';
import * as crypto from 'crypto';
import { startDesktopSync, type DesktopSyncStatus } from '../lib/sync';

/**
 * Desktop DI container — wires all infrastructure adapters for the Tauri shell.
 * Called once at app startup; all singletons are initialized here.
 */
export interface DesktopContainer {
  mongoConnection: MongoConnection;
  backupScheduler: BackupScheduler;
  localDiskAdapter: LocalDiskAdapter;
  backupQueue: BackupQueue;
  supabaseStorageAdapter?: SupabaseStorageAdapter;
  supabaseBackupConfigured: boolean;
  dbConnected: boolean;
  encryptionActive: boolean;
  /** The sync loop, and why it is not running when it is not. */
  sync: DesktopSyncStatus | null;
}

export async function bootstrapDesktop(): Promise<DesktopContainer> {
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017';
  const mongoConnection = MongoConnection.getInstance(mongoUri, 'smart_retail_os');

  let dbConnected = false;
  let encryptionActive = false;

  try {
    await mongoConnection.connect();
    dbConnected = true;
    encryptionActive = true;

    // Apply pending migrations. Resolved from the packaged resources first: an
    // installed app has no source tree, so __dirname pointed at a folder that
    // does not exist and a fresh install applied nothing.
    const runner = new MigrationRunner(mongoConnection.db(), resolveMigrationsDir());
    await runner.up();
  } catch (err) {
    dbConnected = false;
    encryptionActive = false;
    logger.error('[DI] MongoDB connection failed', { error: String(err) });
  }

  // The sync loop starts with the app, not with a screen: a shop that never opens
  // the settings page still has to receive the layout its owner changed. A failure
  // to start is reported, not fatal — the till sells offline either way.
  let sync: DesktopSyncStatus | null = null;
  if (dbConnected) {
    try {
      sync = await startDesktopSync(mongoConnection.db());
      if (!sync.running) logger.warn('[sync] loop not running', { reason: sync.reason });
    } catch (err) {
      logger.error('[sync] loop failed to start', { error: String(err) });
    }
  }

  // Backup infrastructure. Backups live inside the product folder with the
  // database, so one folder is the whole shop's state.
  const backupDir = resolveBackupDir();
  const backupKey = Buffer.from(
    process.env.BACKUP_ENCRYPTION_KEY ?? crypto.randomBytes(32).toString('hex').slice(0, 64),
    'hex',
  );
  const localDiskAdapter = new LocalDiskAdapter(backupDir, backupKey);
  const backupQueue = new BackupQueue(new InMemoryBackupQueueStorage());
  const supabaseStorageAdapter = createSupabaseStorageAdapterFromEnv();
  const supabaseBackupConfigured = supabaseStorageAdapter !== null;

  const backupScheduler = new BackupScheduler(async () => {
    // Phase 01: scheduler wired; actual backup body implemented in Phase 17 (Desktop Shell full)
    // Supabase adapter is available when SUPABASE_URL and SUPABASE_KEY are configured.
    if (!supabaseStorageAdapter) {
      return;
    }

    // The backup queue and scheduler are configured. Actual upload support can be added in
    // the desktop backup implementation once encrypted backup payload creation is available.
  });

  return {
    mongoConnection,
    backupScheduler,
    localDiskAdapter,
    backupQueue,
    supabaseStorageAdapter: supabaseStorageAdapter ?? undefined,
    supabaseBackupConfigured,
    dbConnected,
    encryptionActive,
    sync,
  };
}
