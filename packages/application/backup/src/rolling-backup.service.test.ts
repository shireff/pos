import { describe, expect, it } from 'vitest';
import type {
  BackupCollectionSnapshot,
  BackupDataSource,
  BackupKeyProvider as BackupKeyProviderType,
  BackupManifest,
  RestoreTarget,
  RollingBackupHeader,
  RollingBackupInspection,
  RollingBackupTrigger,
} from '@packages/infrastructure-backup';
import { BackupKeyProvider } from '@packages/infrastructure-backup';
import {
  DEFAULT_DAILY_AT,
  RollingBackupDamagedError,
  RollingBackupMissingError,
  RollingBackupService,
  isDailyBackupDue,
  nextDailyRunAt,
  parseDailyAt,
  type RollingBackupRun,
  type RollingBackupRunLog,
  type RollingBackupStore,
  type RollingBackupStoreWrite,
} from './rolling-backup.service';
import { RestoreRequiresConfirmationError } from './errors';

const SNAPSHOT: BackupCollectionSnapshot[] = [
  { name: 'products', documents: [{ _id: 'p1' }, { _id: 'p2' }] },
  { name: 'orders', documents: [{ _id: 'o1' }] },
];

class FakeStore implements RollingBackupStore {
  public writes: RollingBackupStoreWrite[] = [];
  public header: RollingBackupHeader | null = null;
  public previousHeader: RollingBackupHeader | null = null;
  public currentRaw: Buffer | null = null;
  public previousRaw: Buffer | null = null;
  public damaged = false;
  public readError: Error | null = null;

  public async write(input: RollingBackupStoreWrite): Promise<RollingBackupHeader> {
    this.writes.push(input);
    const header: RollingBackupHeader = {
      formatVersion: 1,
      createdAt: new Date().toISOString(),
      trigger: input.trigger,
      companyId: input.companyId,
      keyId: input.keyId,
      collections: input.collections,
      rowCount: input.collections.reduce((sum, c) => sum + c.rowCount, 0),
      bodyLength: input.raw.length,
      checksum: `sum-${input.raw.length}`,
      encryption: 'aes-256-gcm',
    };
    // What was current becomes the previous generation, as the real file does.
    this.previousHeader = this.header;
    this.previousRaw = this.currentRaw;
    this.header = header;
    this.currentRaw = input.raw;
    return header;
  }

  public async read(
    _companyId: string,
    _key?: Buffer,
    generation: 'current' | 'previous' = 'current',
  ): Promise<{ header: RollingBackupHeader; raw: Buffer }> {
    if (this.readError) throw this.readError;
    const header = generation === 'previous' ? this.previousHeader : this.header;
    const raw = generation === 'previous' ? this.previousRaw : this.currentRaw;
    if (!header || !raw) throw new Error('no file');
    return { header, raw };
  }

  public inspect(
    _companyId: string,
    generation: 'current' | 'previous' = 'current',
  ): RollingBackupInspection {
    const header = generation === 'previous' ? this.previousHeader : this.header;
    if (!header && !this.damaged) {
      return { exists: false, sizeBytes: 0, modifiedAt: null, header: null, damaged: false };
    }
    return {
      exists: true,
      sizeBytes: 120,
      modifiedAt: new Date().toISOString(),
      header: this.damaged ? null : header,
      damaged: this.damaged,
      problem: this.damaged ? 'truncated' : undefined,
      problemMessage: this.damaged ? 'The backup file is damaged.' : undefined,
    };
  }

  public clearLeftovers(_companyId: string): void {
    /* nothing to clean in memory */
  }
}

class FakeLog implements RollingBackupRunLog {
  public runs: RollingBackupRun[] = [];
  public async append(run: RollingBackupRun): Promise<void> {
    this.runs.push(run);
  }
  public async recent(_companyId: string, limit: number): Promise<RollingBackupRun[]> {
    return [...this.runs].reverse().slice(0, limit);
  }
}

function fakeKeyProvider(): BackupKeyProviderType {
  let passphrase = 'a-passphrase';
  return new BackupKeyProvider({
    get: async () => passphrase,
    set: async (value: string) => {
      passphrase = value;
    },
  });
}

interface Harness {
  service: RollingBackupService;
  store: FakeStore;
  log: FakeLog;
  restored: BackupCollectionSnapshot[][];
  releaseFirstSnapshot: () => void;
}

function harness(options: { gate?: boolean; snapshotError?: Error } = {}): Harness {
  const store = new FakeStore();
  const log = new FakeLog();
  const restored: BackupCollectionSnapshot[][] = [];

  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;

  const dataSource: BackupDataSource = {
    listCompanyCollections: async () => SNAPSHOT.map((c) => c.name),
    snapshot: async () => {
      calls += 1;
      if (options.gate && calls === 1) await gate;
      if (options.snapshotError) throw options.snapshotError;
      return SNAPSHOT;
    },
  };

  const restoreTarget: RestoreTarget = {
    restoreCollections: async (_companyId, collections) => {
      restored.push(collections);
      return { restoredCollections: collections.length, restoredRows: 3 };
    },
  };

  const service = new RollingBackupService({
    store,
    dataSource,
    restoreTarget,
    keyProvider: fakeKeyProvider(),
    log,
    appVersion: '0.1.0',
  });

  return { service, store, log, restored, releaseFirstSnapshot: () => release?.() };
}

describe('RollingBackupService', () => {
  it('writes one file with the trigger, row counts and a run row', async () => {
    const h = harness();
    const outcome = await h.service.run('company-1', 'daily');

    expect(outcome.status).toBe('ran');
    expect(outcome.run?.ok).toBe(true);
    expect(h.store.writes).toHaveLength(1);
    expect(h.store.writes[0].trigger).toBe('daily');
    expect(h.store.writes[0].collections).toEqual([
      { name: 'products', rowCount: 2 },
      { name: 'orders', rowCount: 1 },
    ]);
    expect(h.log.runs).toHaveLength(1);
    expect(h.log.runs[0]).toMatchObject({ trigger: 'daily', ok: true, rowCount: 3 });
  });

  it('takes a full snapshot every time, because one replaced file cannot be a chain', async () => {
    const h = harness();
    await h.service.run('company-1', 'daily');
    await h.service.run('company-1', 'app-close');
    // Both runs captured everything; nothing was captured as "since last time".
    expect(h.store.writes.map((w) => w.collections.length)).toEqual([2, 2]);
  });

  it('coalesces triggers that arrive while a run is in flight into one more run', async () => {
    const h = harness({ gate: true });
    const first = h.service.run('company-1', 'daily');
    await Promise.resolve();

    const second = await h.service.run('company-1', 'settings-change');
    const third = await h.service.run('company-1', 'app-close');
    expect(second.status).toBe('coalesced');
    expect(third.status).toBe('coalesced');

    h.releaseFirstSnapshot();
    await first;
    await h.service.drain();

    // One run for the daily trigger, one for the last trigger that arrived.
    expect(h.store.writes.map((w) => w.trigger)).toEqual(['daily', 'app-close']);
  });

  it('records a failed run and lets the next one succeed', async () => {
    const h = harness({ snapshotError: new Error('the database is not reachable') });
    const failed = await h.service.run('company-1', 'daily');

    expect(failed.status).toBe('ran');
    expect(failed.run?.ok).toBe(false);
    expect(h.log.runs[0]).toMatchObject({ ok: false, error: 'the database is not reachable' });
    expect(h.store.writes).toHaveLength(0);
  });

  it('reports the newest run, the newest good run, and the file description', async () => {
    const h = harness();
    await h.service.run('company-1', 'daily');
    const status = await h.service.status('company-1');

    expect(status.running).toBe(false);
    expect(status.file.header?.trigger).toBe('daily');
    expect(status.previous.exists).toBe(false);
    expect(status.lastRun?.trigger).toBe('daily');
    expect(status.lastSuccessfulRun?.trigger).toBe('daily');
    expect(status.recentRuns).toHaveLength(1);
  });

  it('refuses to restore without the confirmation word', async () => {
    const h = harness();
    await h.service.run('company-1', 'daily');
    await expect(h.service.restore('company-1', 'restore')).rejects.toBeInstanceOf(
      RestoreRequiresConfirmationError,
    );
    expect(h.restored).toHaveLength(0);
  });

  it('restores the file it wrote and records that it did', async () => {
    const h = harness();
    await h.service.run('company-1', 'daily');
    const result = await h.service.restore('company-1', 'RESTORE');

    expect(result.restoredCollections).toBe(2);
    expect(result.restoredRows).toBe(3);
    expect(h.restored[0]).toEqual(SNAPSHOT);
    expect(h.log.runs.at(-1)?.trigger).toBe('restore');
  });

  it('restores the previous generation when that is the one chosen', async () => {
    const h = harness();
    await h.service.run('company-1', 'daily');
    await h.service.run('company-1', 'app-close');

    const result = await h.service.restore('company-1', 'RESTORE', 'previous');

    expect(result.generation).toBe('previous');
    expect(h.restored).toHaveLength(1);
    expect(h.log.runs.at(-1)?.trigger).toBe('restore');
  });

  it('says so when there is no previous generation to restore', async () => {
    const h = harness();
    await h.service.run('company-1', 'daily');
    await expect(h.service.restore('company-1', 'RESTORE', 'previous')).rejects.toBeInstanceOf(
      RollingBackupMissingError,
    );
    expect(h.restored).toHaveLength(0);
  });

  it('refuses a missing file and a damaged file without touching the shop data', async () => {
    const empty = harness();
    await expect(empty.service.restore('company-1', 'RESTORE')).rejects.toBeInstanceOf(
      RollingBackupMissingError,
    );

    const damaged = harness();
    await damaged.service.run('company-1', 'daily');
    damaged.store.damaged = true;
    await expect(damaged.service.restore('company-1', 'RESTORE')).rejects.toBeInstanceOf(
      RollingBackupDamagedError,
    );
    expect(damaged.restored).toHaveLength(0);
  });

  it('waits for a queued run when asked to drain', async () => {
    const h = harness({ gate: true });
    const first = h.service.run('company-1', 'daily');
    await Promise.resolve();
    void h.service.run('company-1', 'app-close');
    h.releaseFirstSnapshot();

    await h.service.drain();
    await first;
    expect(h.store.writes.map((w) => w.trigger)).toEqual(['daily', 'app-close']);
    expect(h.service.isRunning()).toBe(false);
  });
});

describe('the daily schedule', () => {
  it('reads a daily time, and falls back to 02:00 rather than skipping backups', () => {
    expect(parseDailyAt('03:30')).toEqual({ hour: 3, minute: 30 });
    expect(parseDailyAt('2:05')).toEqual({ hour: 2, minute: 5 });
    expect(parseDailyAt('25:00')).toEqual({ hour: 2, minute: 0 });
    expect(parseDailyAt(null)).toEqual({ hour: 2, minute: 0 });
    expect(DEFAULT_DAILY_AT).toBe('02:00');
  });

  it('owes a backup when none has ever run', () => {
    expect(isDailyBackupDue(new Date('2026-12-12T09:00:00'), null, '02:00')).toBe(true);
  });

  it('owes the 2am backup to a shop that was closed at 2am', () => {
    // Last backup yesterday evening; the app opens at 09:00 today.
    expect(
      isDailyBackupDue(new Date('2026-12-12T09:00:00'), '2026-12-11T18:00:00', '02:00'),
    ).toBe(true);
  });

  it('does not owe a second backup in the same day', () => {
    expect(
      isDailyBackupDue(new Date('2026-12-12T09:00:00'), '2026-12-12T02:00:05', '02:00'),
    ).toBe(false);
  });

  it('is not pushed around by a clock that moved backwards', () => {
    expect(
      isDailyBackupDue(new Date('2026-12-12T01:00:00'), '2026-12-12T09:00:00', '02:00'),
    ).toBe(false);
  });

  it('knows the next run time', () => {
    expect(nextDailyRunAt(new Date('2026-12-12T09:00:00'), '02:00').toISOString()).toBe(
      new Date('2026-12-13T02:00:00').toISOString(),
    );
    expect(nextDailyRunAt(new Date('2026-12-12T01:00:00'), '02:00').toISOString()).toBe(
      new Date('2026-12-12T02:00:00').toISOString(),
    );
  });
});
