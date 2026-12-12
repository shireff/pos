import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { LocaleProvider } from '@packages/ui-components';
import { RollingBackupView, formatBackupSize } from './BackupRestorePage';
import type { RollingBackupStatusView } from '../../lib/api/backups';

// The page fetches nothing when the view is handed its data, so the screen can
// be checked without an API, a database or a browser.
vi.mock('../../lib/api/backups', () => ({ rollingBackupApi: {} }));
vi.mock('../../lib/backup/rolling-backup-controller', () => ({
  rollingBackup: { subscribe: () => () => undefined },
}));

const noop = () => undefined;

function view(overrides: Partial<RollingBackupStatusView> = {}): RollingBackupStatusView {
  return {
    status: {
      running: false,
      file: {
        exists: true,
        sizeBytes: 4096,
        modifiedAt: '2026-12-12T18:00:00.000Z',
        damaged: false,
        header: {
          createdAt: '2026-12-12T18:00:00.000Z',
          trigger: 'app-close',
          rowCount: 12_345,
          checksum: 'abcdef0123456789abcdef',
          keyId: 'key-a',
          collections: [{ name: 'products', rowCount: 12_345 }],
        },
      },
      lastRun: {
        id: 'run-1',
        trigger: 'app-close',
        startedAt: '2026-12-12T18:00:00.000Z',
        finishedAt: '2026-12-12T18:00:01.000Z',
        ok: true,
        rowCount: 12_345,
      },
      lastSuccessfulRun: {
        id: 'run-1',
        trigger: 'app-close',
        startedAt: '2026-12-12T18:00:00.000Z',
        finishedAt: '2026-12-12T18:00:01.000Z',
        ok: true,
        rowCount: 12_345,
      },
      previous: {
        exists: true,
        sizeBytes: 2048,
        modifiedAt: '2026-12-11T18:00:00.000Z',
        damaged: false,
        header: {
          createdAt: '2026-12-11T18:00:00.000Z',
          trigger: 'daily',
          rowCount: 12_000,
          checksum: 'ffff0123456789abcdef',
          keyId: 'key-a',
          collections: [{ name: 'products', rowCount: 12_000 }],
        },
      },
      recentRuns: [],
    },
    settings: { dailyAt: '02:00', onSettingsChange: true, onAppClose: true },
    nextDailyAt: '2026-12-13T00:00:00.000Z',
    folder: '/var/backups/clients/company-1',
    filePath: '/var/backups/clients/company-1/shop-backup.posbak',
    ...overrides,
  };
}

function render(el: React.ReactElement): string {
  return renderToString(React.createElement(LocaleProvider, { locale: 'en' }, el));
}

function screen(statusView: RollingBackupStatusView | null, loading = false): string {
  return render(
    React.createElement(RollingBackupView, {
      view: statusView,
      loading,
      progress: 'idle',
      restored: null,
      onRunNow: noop,
      onSaveSettings: noop,
      onOpenRestore: noop,
    }),
  );
}

describe('the backup screen', () => {
  it('shows which file it is, when it was written, why, and how much is in it', () => {
    const html = screen(view());

    expect(html).toContain('/var/backups/clients/company-1/shop-backup.posbak');
    expect(html).toContain('12,345');
    expect(html).toContain('4 KB');
    // The reason, in words rather than as a code.
    expect(html).toContain('The app closing');
    expect(html).toContain('Previous backup');
    expect(html).toContain('Restore the previous backup');
    expect(html).toContain('Restore the current backup');
    expect(html).toContain('abcdef0123456789');
  });

  it('says there is no backup yet instead of showing an empty file', () => {
    const html = screen(
      view({
        status: {
          ...view().status,
          file: { exists: false, sizeBytes: 0, modifiedAt: null, damaged: false, header: null },
          previous: { exists: false, sizeBytes: 0, modifiedAt: null, damaged: false, header: null },
        },
      }),
    );

    expect(html).toContain('No backup file yet');
    expect(html).toContain('No previous backup yet');
    // Restoring nothing is not offered at all, rather than offered and greyed.
    expect(html).toContain('There is no usable backup file to restore right now');
    expect(html).not.toContain('Restore the current backup');
  });

  it('marks a damaged file and refuses to offer a restore', () => {
    const html = screen(
      view({
        status: {
          ...view().status,
          file: {
            exists: true,
            sizeBytes: 4096,
            modifiedAt: '2026-12-12T18:00:00.000Z',
            damaged: true,
            problemMessage: 'This backup file is damaged: it stops in the middle of its description.',
            header: null,
          },
          previous: { exists: false, sizeBytes: 0, modifiedAt: null, damaged: false, header: null },
        },
      }),
    );

    expect(html).toContain('The backup file is damaged');
    expect(html).toContain('stops in the middle of its description');
    expect(html).toContain('There is no usable backup file to restore right now');
  });

  it('keeps the last good backup visible when the latest attempt failed', () => {
    const html = screen(
      view({
        status: {
          ...view().status,
          lastRun: {
            id: 'run-2',
            trigger: 'daily',
            startedAt: '2026-12-12T02:00:00.000Z',
            finishedAt: '2026-12-12T02:00:01.000Z',
            ok: false,
            error: 'the disk is full',
          },
        },
      }),
    );

    expect(html).toContain('The last attempt failed');
    expect(html).toContain('the disk is full');
    expect(html).toContain('Last good backup');
  });

  it('shows the three triggers and the next daily run', () => {
    const html = screen(view());

    expect(html).toContain('When a backup is taken');
    expect(html).toContain('Every day at');
    expect(html).toContain('Whenever a setting changes');
    expect(html).toContain('When the app closes');
    expect(html).toContain('Next backup:');
    expect(html).toContain('value="02:00"');
  });

  it('reports a restore that happened in rows and collections', () => {
    const html = render(
      React.createElement(RollingBackupView, {
        view: view(),
        loading: false,
        progress: 'idle',
        restored: {
          createdAt: '2026-12-12T18:00:00.000Z',
          generation: 'current',
          restoredCollections: 7,
          restoredRows: 900,
          requiresRestart: true,
        },
        onRunNow: noop,
        onSaveSettings: noop,
        onOpenRestore: noop,
      }),
    );

    expect(html).toContain('Restored 7 collections and 900 rows');
  });

  it('formats sizes the way a shopkeeper reads them', () => {
    expect(formatBackupSize(512)).toBe('512 B');
    expect(formatBackupSize(4096)).toBe('4 KB');
    expect(formatBackupSize(5 * 1024 * 1024)).toBe('5 MB');
  });
});
