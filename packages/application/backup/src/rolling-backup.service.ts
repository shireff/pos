import {
  BackupCollectionStat,
  BackupDataSource,
  BackupGeneration,
  BackupKeyProvider,
  BackupKey,
  RollingBackupFileError,
  RollingBackupHeader,
  RollingBackupInspection,
  RollingBackupTrigger,
  RestoreTarget,
  serializeSnapshot,
  deserializeSnapshot,
} from '@packages/infrastructure-backup';
import { BackupDecryptError, BackupIntegrityError, RestoreRequiresConfirmationError } from './errors';

/**
 * The rolling backup: one file, replaced, written for three reasons.
 *
 * Two rules shape this service.
 *
 * 1. Every run is a FULL snapshot. The existing backup lane can write
 *    incremental files because it keeps a chain of them. A single file that is
 *    replaced cannot: an incremental file on its own restores a fraction of the
 *    shop's data and says nothing about the rest. So the rolling file is always
 *    complete, which is also what makes "restore the file" a sentence that
 *    means something.
 *
 * 2. Runs are serialised and coalesced. Three triggers can fire within seconds
 *    of each other (a settings change, then the shop closes). Writing the file
 *    three times is waste, and two writers racing over one file is worse. A run
 *    that is asked for while another is in flight is remembered once, and runs
 *    as soon as the current one finishes.
 */

export type RollingBackupOutcomeStatus = 'ran' | 'coalesced';

export interface RollingBackupRun {
  readonly id: string;
  readonly companyId: string;
  readonly trigger: RollingBackupTrigger;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly ok: boolean;
  readonly sizeBytes?: number;
  readonly rowCount?: number;
  readonly checksum?: string;
  readonly error?: string;
}

export interface RollingBackupRunOutcome {
  readonly status: RollingBackupOutcomeStatus;
  readonly run?: RollingBackupRun;
}

export interface RollingBackupStatus {
  readonly running: boolean;
  readonly file: RollingBackupInspection;
  /** The generation before the current one, when one is kept. */
  readonly previous: RollingBackupInspection;
  readonly lastRun: RollingBackupRun | null;
  readonly lastSuccessfulRun: RollingBackupRun | null;
  readonly recentRuns: readonly RollingBackupRun[];
}

export interface RollingBackupStoreWrite {
  readonly companyId: string;
  readonly raw: Buffer;
  readonly key: Buffer;
  readonly keyId: string;
  readonly trigger: RollingBackupTrigger;
  readonly collections: BackupCollectionStat[];
  readonly appVersion?: string;
}

/** The single file on disk. Implemented by RollingBackupFile. */
export interface RollingBackupStore {
  write(input: RollingBackupStoreWrite): Promise<RollingBackupHeader>;
  read(
    companyId: string,
    key: Buffer,
    generation?: BackupGeneration,
  ): Promise<{ header: RollingBackupHeader; raw: Buffer }>;
  inspect(companyId: string, generation?: BackupGeneration): RollingBackupInspection;
  clearLeftovers(companyId: string): void;
}

/** The run history. Small rows of text: what happened, when, and why. */
export interface RollingBackupRunLog {
  append(run: RollingBackupRun): Promise<void>;
  recent(companyId: string, limit: number): Promise<RollingBackupRun[]>;
}

export interface RollingBackupPorts {
  readonly store: RollingBackupStore;
  readonly dataSource: BackupDataSource;
  readonly restoreTarget: RestoreTarget;
  readonly keyProvider: BackupKeyProvider;
  readonly log: RollingBackupRunLog;
  readonly appVersion?: string;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export interface RollingBackupRestoreResult {
  readonly createdAt: string;
  readonly generation: BackupGeneration;
  readonly restoredCollections: number;
  readonly restoredRows: number;
}

export class RollingBackupMissingError extends Error {
  public readonly code = 'ROLLING_BACKUP_MISSING';
  public readonly statusCode = 404;

  public constructor() {
    super('There is no backup file to restore from yet.');
    this.name = 'RollingBackupMissingError';
  }
}

export class RollingBackupDamagedError extends Error {
  public readonly code = 'ROLLING_BACKUP_DAMAGED';
  public readonly statusCode = 422;

  public constructor(public readonly problem: string) {
    super(problem);
    this.name = 'RollingBackupDamagedError';
  }
}

const DAILY_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
export const DEFAULT_DAILY_AT = '02:00';

/**
 * The hour and minute of a daily time, with the default when the stored value
 * is missing or malformed. A malformed schedule must not stop backups.
 */
export function parseDailyAt(dailyAt: string | null | undefined): { hour: number; minute: number } {
  const match = DAILY_PATTERN.exec((dailyAt ?? '').trim());
  if (!match) {
    const [hour, minute] = DEFAULT_DAILY_AT.split(':').map(Number);
    return { hour, minute };
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** The most recent scheduled time at or before `now`. */
export function lastDailyOccurrence(now: Date, dailyAt: string): Date {
  const { hour, minute } = parseDailyAt(dailyAt);
  const occurrence = new Date(now.getTime());
  occurrence.setHours(hour, minute, 0, 0);
  if (occurrence.getTime() > now.getTime()) {
    occurrence.setDate(occurrence.getDate() - 1);
  }
  return occurrence;
}

/** The next scheduled time after `now`. */
export function nextDailyRunAt(now: Date, dailyAt: string): Date {
  const { hour, minute } = parseDailyAt(dailyAt);
  const next = new Date(now.getTime());
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

/**
 * Whether the daily backup is owed.
 *
 * Compared against the last *scheduled* occurrence rather than against "24 hours
 * ago", so a shop that closes at six and opens at nine gets its 2am backup when
 * it opens instead of silently never running it. A clock that moved backwards
 * cannot make this loop: a last run in the future simply means nothing is owed.
 */
export function isDailyBackupDue(
  now: Date,
  lastSuccessAt: string | null | undefined,
  dailyAt: string,
): boolean {
  if (!lastSuccessAt) return true;
  const last = new Date(lastSuccessAt).getTime();
  if (!Number.isFinite(last)) return true;
  return last < lastDailyOccurrence(now, dailyAt).getTime();
}

export class RollingBackupService {
  private pump: Promise<RollingBackupRun> | null = null;
  private queuedTrigger: RollingBackupTrigger | null = null;
  private readonly now: () => Date;
  private readonly newId: () => string;

  public constructor(private readonly ports: RollingBackupPorts) {
    this.now = ports.now ?? (() => new Date());
    this.newId =
      ports.newId ??
      (() => `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  }

  public isRunning(): boolean {
    return this.pump !== null;
  }

  /**
   * Asks for a backup. Returns `coalesced` when another run is already going:
   * the trigger is remembered and the caller does not wait, because a settings
   * save must not hang on a backup.
   */
  public async run(
    companyId: string,
    trigger: RollingBackupTrigger,
  ): Promise<RollingBackupRunOutcome> {
    if (this.pump) {
      this.queuedTrigger = trigger;
      return { status: 'coalesced' };
    }

    const started = this.pumpRun(companyId, trigger);
    const run = await started;
    return { status: 'ran', run };
  }

  /**
   * Waits until no backup is running and none is queued. Used before a restore
   * (so the file cannot be replaced mid-read) and before the app closes.
   */
  public async drain(): Promise<void> {
    while (this.pump) {
      await this.pump.catch(() => undefined);
    }
  }

  public async status(companyId: string): Promise<RollingBackupStatus> {
    const recentRuns = await this.ports.log.recent(companyId, 10);
    const lastRun = recentRuns[0] ?? null;
    const lastSuccessfulRun = recentRuns.find((run) => run.ok) ?? null;
    return {
      running: this.isRunning(),
      file: this.ports.store.inspect(companyId),
      previous: this.ports.store.inspect(companyId, 'previous'),
      lastRun,
      lastSuccessfulRun,
      recentRuns,
    };
  }

  /**
   * Puts the file back. The confirmation word is not ceremony: this replaces
   * every product, sale and customer in the shop with what the file holds.
   */
  public async restore(
    companyId: string,
    confirmText: string,
    generation: BackupGeneration = 'current',
  ): Promise<RollingBackupRestoreResult> {
    if (confirmText !== 'RESTORE') throw new RestoreRequiresConfirmationError();

    await this.drain();

    const inspection = this.ports.store.inspect(companyId, generation);
    if (!inspection.exists || !inspection.header) {
      if (inspection.damaged) {
        throw new RollingBackupDamagedError(
          inspection.problemMessage ?? 'The backup file is damaged and cannot be restored.',
        );
      }
      throw new RollingBackupMissingError();
    }

    const key: BackupKey = await this.ports.keyProvider.resolveKey();
    const { header, raw } = await this.readOrExplain(companyId, key.key, generation);

    const collections = deserializeSnapshot(raw);
    const restored = await this.ports.restoreTarget.restoreCollections(companyId, collections);

    const finishedAt = this.now().toISOString();
    await this.ports.log.append({
      id: this.newId(),
      companyId,
      trigger: 'restore',
      startedAt: finishedAt,
      finishedAt,
      ok: true,
      rowCount: header.rowCount,
      checksum: header.checksum,
    });

    return {
      createdAt: header.createdAt,
      generation,
      restoredCollections: restored.restoredCollections,
      restoredRows: restored.restoredRows,
    };
  }

  private async pumpRun(companyId: string, firstTrigger: RollingBackupTrigger): Promise<RollingBackupRun> {
    let lastRun!: RollingBackupRun;
    const loop = (async () => {
      let trigger: RollingBackupTrigger | null = firstTrigger;
      while (trigger) {
        lastRun = await this.executeOnce(companyId, trigger);
        const queued = this.queuedTrigger;
        this.queuedTrigger = null;
        trigger = queued;
      }
      return lastRun;
    })();

    this.pump = loop;
    try {
      return await loop;
    } finally {
      this.pump = null;
    }
  }

  private async readOrExplain(
    companyId: string,
    key: Buffer,
    generation: BackupGeneration,
  ): Promise<{ header: RollingBackupHeader; raw: Buffer }> {
    try {
      return await this.ports.store.read(companyId, key, generation);
    } catch (error) {
      if (error instanceof RollingBackupFileError) {
        if (error.code === 'DECRYPT_FAILED') throw new BackupDecryptError();
        if (error.code === 'NOT_FOUND') throw new RollingBackupMissingError();
        if (error.code === 'BAD_KEY') throw new BackupDecryptError();
        throw new BackupIntegrityError();
      }
      throw error;
    }
  }

  private async executeOnce(
    companyId: string,
    trigger: RollingBackupTrigger,
  ): Promise<RollingBackupRun> {
    const startedAt = this.now().toISOString();
    try {
      const key = await this.ports.keyProvider.resolveKey();
      const collections = await this.ports.dataSource.snapshot(companyId, { full: true });
      const raw = serializeSnapshot(collections);

      this.ports.store.clearLeftovers(companyId);
      const header = await this.ports.store.write({
        companyId,
        raw,
        key: key.key,
        keyId: key.keyId,
        trigger,
        collections: collections.map((collection) => ({
          name: collection.name,
          rowCount: collection.documents.length,
        })),
        appVersion: this.ports.appVersion,
      });

      const run: RollingBackupRun = {
        id: this.newId(),
        companyId,
        trigger,
        startedAt,
        finishedAt: this.now().toISOString(),
        ok: true,
        rowCount: header.rowCount,
        checksum: header.checksum,
        sizeBytes: header.bodyLength,
      };
      await this.ports.log.append(run);
      return run;
    } catch (error) {
      const run: RollingBackupRun = {
        id: this.newId(),
        companyId,
        trigger,
        startedAt,
        finishedAt: this.now().toISOString(),
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
      // A failed run is recorded, not thrown: the caller is often a lifecycle
      // event (a settings save, the app closing) that must not fail because the
      // disk was busy. The screen reads the run log and says what went wrong.
      await this.ports.log.append(run).catch(() => undefined);
      return run;
    }
  }
}
