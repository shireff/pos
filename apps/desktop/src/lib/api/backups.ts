import { client } from './client';

/**
 * The shop's rolling backup: one file, replaced.
 *
 * Everything here reads or writes that one file. There is no list of backups to
 * page through, because there is one.
 */

/** Which of the two files on disk a read or a restore means. */
export type BackupGeneration = 'current' | 'previous';

export type RollingBackupTrigger =
  | 'daily'
  | 'settings-change'
  | 'app-close'
  | 'manual'
  | 'catch-up'
  | 'restore';

export interface RollingBackupRunView {
  id: string;
  trigger: RollingBackupTrigger;
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  sizeBytes?: number;
  rowCount?: number;
  checksum?: string;
  error?: string;
}

export interface RollingBackupFileView {
  exists: boolean;
  sizeBytes: number;
  modifiedAt: string | null;
  damaged: boolean;
  problem?: string;
  problemMessage?: string;
  header: {
    createdAt: string;
    trigger: RollingBackupTrigger;
    rowCount: number;
    checksum: string;
    keyId: string;
    collections: Array<{ name: string; rowCount: number }>;
  } | null;
}

export interface RollingBackupSettingsView {
  dailyAt: string;
  onSettingsChange: boolean;
  onAppClose: boolean;
}

export interface RollingBackupStatusView {
  status: {
    running: boolean;
    file: RollingBackupFileView;
    /** The generation before the current one, when one is kept. */
    previous: RollingBackupFileView;
    lastRun: RollingBackupRunView | null;
    lastSuccessfulRun: RollingBackupRunView | null;
    recentRuns: RollingBackupRunView[];
  };
  settings: RollingBackupSettingsView;
  nextDailyAt: string;
  folder: string;
  filePath: string;
}

export interface RollingBackupRunResult {
  status: 'ran' | 'coalesced';
  run?: RollingBackupRunView;
}

export interface RollingBackupRestoreResult {
  createdAt: string;
  generation: BackupGeneration;
  restoredCollections: number;
  restoredRows: number;
  requiresRestart: boolean;
}

export interface RollingBackupSessionResult {
  scheduled: boolean;
  nextDailyAt: string;
  catchUp: { due: boolean; trigger?: string; ok?: boolean; error?: string } | null;
}

const BASE = '/api/v1/backups/rolling';

export const rollingBackupApi = {
  async status(): Promise<RollingBackupStatusView> {
    const response = await client.get<{ data: RollingBackupStatusView }>(BASE);
    return response.data.data;
  },

  async run(trigger: Exclude<RollingBackupTrigger, 'daily' | 'catch-up' | 'restore'>): Promise<RollingBackupRunResult> {
    const response = await client.post<{ data: RollingBackupRunResult }>(BASE, { trigger });
    return response.data.data;
  },

  async restore(generation: BackupGeneration = 'current'): Promise<RollingBackupRestoreResult> {
    const response = await client.post<{ data: RollingBackupRestoreResult }>(`${BASE}/restore`, {
      confirmText: 'RESTORE',
      generation,
    });
    return response.data.data;
  },

  async saveSettings(
    patch: Partial<RollingBackupSettingsView>,
  ): Promise<{ settings: RollingBackupSettingsView; nextDailyAt: string }> {
    const response = await client.put<{ data: { settings: RollingBackupSettingsView; nextDailyAt: string } }>(
      `${BASE}/settings`,
      patch,
    );
    return response.data.data;
  },

  async startSession(): Promise<RollingBackupSessionResult> {
    const response = await client.post<{ data: RollingBackupSessionResult }>(`${BASE}/session`);
    return response.data.data;
  },
};
