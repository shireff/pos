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

export interface NativeDesktopStatus {
  dbConnected: boolean;
  encryptionActive: boolean;
}

export interface NativeDesktopContainer {
  mongoConnection: MongoConnection;
  backupScheduler: BackupScheduler;
  localDiskAdapter: LocalDiskAdapter;
  backupQueue: BackupQueue;
  supabaseStorageAdapter?: SupabaseStorageAdapter;
  supabaseBackupConfigured: boolean;
  dbConnected: boolean;
  encryptionActive: boolean;
}

export async function bootstrapNativeDesktop(): Promise<NativeDesktopContainer> {
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017';
  const mongoConnection = MongoConnection.getInstance(mongoUri, 'smart_retail_os');

  let dbConnected = false;
  let encryptionActive = false;

  try {
    await mongoConnection.connect();
    dbConnected = true;
    encryptionActive = true;

    // Resolved from the packaged resources first: an installed app has no source
    // tree, so __dirname pointed at a folder that does not exist.
    const runner = new MigrationRunner(mongoConnection.db(), resolveMigrationsDir());
    await runner.up();
  } catch (err) {
    dbConnected = false;
    encryptionActive = false;
    logger.error('[DI] MongoDB connection failed', { error: String(err) });
  }

  // Backups live inside the product folder with the database.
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
    if (!supabaseStorageAdapter) {
      return;
    }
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
  };
}
