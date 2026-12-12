import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  useT,
  Icon,
  Modal,
  Field,
  useToast,
  BackupProgressBanner,
  type BackupProgressStatus,
} from '@packages/ui-components';
import {
  rollingBackupApi,
  type BackupGeneration,
  type RollingBackupRestoreResult,
  type RollingBackupSettingsView,
  type RollingBackupStatusView,
  type RollingBackupTrigger,
} from '../../lib/api/backups';
import { rollingBackup } from '../../lib/backup/rolling-backup-controller';

const TRIGGER_LABELS: Record<RollingBackupTrigger, string> = {
  daily: 'backup.trigger.daily',
  'settings-change': 'backup.trigger.settingsChange',
  'app-close': 'backup.trigger.appClose',
  manual: 'backup.trigger.manual',
  'catch-up': 'backup.trigger.catchUp',
  restore: 'backup.trigger.restore',
};

export function formatBackupSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

export interface RollingBackupViewProps {
  view: RollingBackupStatusView | null;
  loading: boolean;
  progress: BackupProgressStatus;
  progressMessage?: string;
  restored: RollingBackupRestoreResult | null;
  onRunNow: () => void;
  onSaveSettings: (patch: Partial<RollingBackupSettingsView>) => void;
  onOpenRestore: (generation: BackupGeneration) => void;
}

/**
 * What the screen shows, with nothing fetched inside it.
 *
 * Kept separate from the page so the facts on it can be checked: which file,
 * when it was written, why, how much is in it, and whether restoring it is even
 * possible. Those are the things a person reads before trusting a backup.
 */
export function RollingBackupView({
  view,
  loading,
  progress,
  progressMessage,
  restored,
  onRunNow,
  onSaveSettings,
  onOpenRestore,
}: RollingBackupViewProps): React.ReactElement {
  const t = useT();

  const file = view?.status.file;
  const header = file?.header ?? null;
  const previous = view?.status.previous;
  const previousHeader = previous?.header ?? null;
  const lastRun = view?.status.lastRun ?? null;
  const lastGood = view?.status.lastSuccessfulRun ?? null;
  const settings = view?.settings;

  const nextDaily = useMemo(() => {
    if (!view?.nextDailyAt) return null;
    return new Date(view.nextDailyAt);
  }, [view?.nextDailyAt]);

  const canRestoreCurrent = Boolean(file?.exists) && !file?.damaged;
  const canRestorePrevious = Boolean(previous?.exists) && !previous?.damaged;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('backup.title')}</h1>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={onRunNow}
          disabled={progress === 'running' || view?.status.running}
        >
          <Icon name="archive" size={16} />
          {progress === 'running' || view?.status.running
            ? t('backup.backingUp')
            : t('backup.backUpNow')}
        </button>
      </div>

      <BackupProgressBanner status={progress} message={progressMessage} />

      {restored && (
        <div className="info-banner">
          {t('backup.restored', {
            collections: restored.restoredCollections,
            rows: restored.restoredRows,
          })}
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('backup.file')}</h2>
        </div>
        <div className="card-body">
          {loading ? (
            <p className="muted">{t('common.loading')}</p>
          ) : !file?.exists ? (
            <p className="muted">{t('backup.noFileYet')}</p>
          ) : (
            <>
              {file.damaged && (
                <div className="info-banner">
                  {t('backup.damaged')}
                  {file.problemMessage ? ` — ${file.problemMessage}` : ''}
                </div>
              )}

              <p>
                <span className="muted">{t('backup.lastWritten')}: </span>
                <strong>{header ? new Date(header.createdAt).toLocaleString() : '—'}</strong>
              </p>
              <p>
                <span className="muted">{t('backup.trigger')}: </span>
                <strong>{header ? t(TRIGGER_LABELS[header.trigger]) : '—'}</strong>
              </p>
              <p>
                <span className="muted">{t('backup.rowsCount')}: </span>
                <strong>{header ? header.rowCount.toLocaleString() : '—'}</strong>
                <span className="muted"> · {t('backup.size')}: </span>
                <strong>{formatBackupSize(file.sizeBytes)}</strong>
              </p>
              <p className="muted small">
                {t('backup.filePath')}: <code dir="ltr">{view?.filePath}</code>
              </p>
              {header && (
                <p className="muted small">
                  {t('backup.integrity')}: <code dir="ltr">{header.checksum.slice(0, 16)}</code>
                </p>
              )}

              {lastRun && !lastRun.ok && (
                <p className="muted small">
                  {t('backup.lastAttemptFailed')}: {lastRun.error ?? t('backup.failure')}
                  {lastGood
                    ? ` · ${t('backup.lastGoodBackup')}: ${new Date(lastGood.finishedAt).toLocaleString()}`
                    : ''}
                </p>
              )}

            </>
          )}

          {!loading && (
            <p className="muted small">
              {previous?.exists && previousHeader
                ? `${t('backup.previousGeneration')}: ${new Date(previousHeader.createdAt).toLocaleString()} · ${previousHeader.rowCount.toLocaleString()} ${t('backup.rowsCount')}${previous.damaged ? ` · ${t('backup.damagedShort')}` : ''}`
                : t('backup.noPreviousGeneration')}
            </p>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('backup.triggers')}</h2>
        </div>
        <div className="card-body backup-settings">
          <Field label={t('backup.dailyTime')} htmlFor="backup-daily-at">
            <input
              id="backup-daily-at"
              type="time"
              className="form-input"
              value={settings?.dailyAt ?? '02:00'}
              onChange={(event) => onSaveSettings({ dailyAt: event.target.value || '02:00' })}
            />
          </Field>

          <Field label={t('backup.onSettingsChange')} htmlFor="backup-on-settings-change">
            <input
              id="backup-on-settings-change"
              type="checkbox"
              checked={settings?.onSettingsChange ?? true}
              onChange={(event) => onSaveSettings({ onSettingsChange: event.target.checked })}
            />
          </Field>

          <Field label={t('backup.onAppClose')} htmlFor="backup-on-app-close">
            <input
              id="backup-on-app-close"
              type="checkbox"
              checked={settings?.onAppClose ?? true}
              onChange={(event) => onSaveSettings({ onAppClose: event.target.checked })}
            />
          </Field>

          {nextDaily && (
            <p className="muted small">
              {t('backup.nextRun', { time: nextDaily.toLocaleString() })}
            </p>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('backup.restore')}</h2>
        </div>
        <div className="card-body">
          <p className="muted">{t('backup.restoreExplain')}</p>

          {canRestoreCurrent && header && (
            <button type="button" className="btn btn-ghost" onClick={() => onOpenRestore('current')}>
              <Icon name="refresh" size={16} />
              {t('backup.restoreCurrent', { time: new Date(header.createdAt).toLocaleString() })}
            </button>
          )}

          {canRestorePrevious && previousHeader && (
            <button type="button" className="btn btn-ghost" onClick={() => onOpenRestore('previous')}>
              <Icon name="refresh" size={16} />
              {t('backup.restorePrevious', {
                time: new Date(previousHeader.createdAt).toLocaleString(),
              })}
            </button>
          )}

          {!canRestoreCurrent && !canRestorePrevious && !loading && (
            <p className="muted small">{t('backup.restoreUnavailable')}</p>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * One file, three reasons, and a way back.
 *
 * The screen shows the file rather than a list of backups, because there is one:
 * when it was written, why, how much is in it, and where it lives. The restore
 * card acts on that same file, and says plainly what it will replace.
 */
export function BackupRestorePage(): React.ReactElement {
  const t = useT();
  const toast = useToast();

  const [view, setView] = useState<RollingBackupStatusView | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<BackupProgressStatus>('idle');
  const [progressMessage, setProgressMessage] = useState<string | undefined>();

  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreGeneration, setRestoreGeneration] = useState<BackupGeneration>('current');
  const [confirmText, setConfirmText] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restored, setRestored] = useState<RollingBackupRestoreResult | null>(null);

  const refresh = useCallback(async () => {
    try {
      setView(await rollingBackupApi.status());
    } catch {
      toast.push({ type: 'error', msg: t('backup.failure') });
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    void refresh();
    return rollingBackup.subscribe(() => void refresh());
  }, [refresh]);

  // While a backup is being written, follow it rather than showing a still frame.
  useEffect(() => {
    if (!view?.status.running) return undefined;
    const timer = setInterval(() => void refresh(), 2_000);
    return () => clearInterval(timer);
  }, [view?.status.running, refresh]);

  const handleRunNow = async () => {
    setProgress('running');
    setProgressMessage(undefined);
    try {
      const result = await rollingBackupApi.run('manual');
      await refresh();
      setProgress(result.run?.ok === false ? 'error' : 'success');
      setProgressMessage(
        result.run?.ok === false ? result.run?.error ?? t('backup.failure') : t('backup.success'),
      );
    } catch {
      setProgress('error');
      setProgressMessage(t('backup.failure'));
    }
  };

  const saveSettings = async (patch: Partial<RollingBackupSettingsView>) => {
    try {
      await rollingBackupApi.saveSettings(patch);
      await refresh();
      toast.push({ type: 'success', msg: t('backup.saved') });
    } catch {
      toast.push({ type: 'error', msg: t('backup.failure') });
    }
  };

  const handleRestore = async () => {
    setRestoreBusy(true);
    setRestoreError(null);
    try {
      const result = await rollingBackupApi.restore(restoreGeneration);
      setRestored(result);
      setRestoreOpen(false);
      setConfirmText('');
      await refresh();
    } catch (error) {
      setRestoreError(
        error instanceof Error && error.message ? error.message : t('backup.failure'),
      );
    } finally {
      setRestoreBusy(false);
    }
  };

  const restoreSource =
    restoreGeneration === 'previous' ? view?.status.previous : view?.status.file;
  const restoreHeader = restoreSource?.header ?? null;

  return (
    <div className="page">
      <RollingBackupView
        view={view}
        loading={loading}
        progress={progress}
        progressMessage={progressMessage}
        restored={restored}
        onRunNow={() => void handleRunNow()}
        onSaveSettings={(patch) => void saveSettings(patch)}
        onOpenRestore={(generation) => {
          setRestoreError(null);
          setConfirmText('');
          setRestoreGeneration(generation);
          setRestoreOpen(true);
        }}
      />

      <Modal
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        title={t('backup.confirmRestore')}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRestoreOpen(false)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={confirmText !== 'RESTORE' || restoreBusy}
              onClick={() => void handleRestore()}
            >
              {restoreBusy ? t('backup.restoring') : t('backup.confirmRestore')}
            </button>
          </>
        }
      >
        <p>{t('backup.confirmRestoreDesc')}</p>
        {restoreHeader && (
          <p className="muted small">
            {restoreGeneration === 'previous'
              ? t('backup.previousGeneration')
              : t('backup.currentGeneration')}
            : {new Date(restoreHeader.createdAt).toLocaleString()} ·{' '}
            {restoreHeader.rowCount.toLocaleString()} {t('backup.rowsCount')}
          </p>
        )}
        <Field label={t('backup.confirmText')} htmlFor="backup-confirm-text">
          <input
            id="backup-confirm-text"
            className="form-input"
            dir="ltr"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            placeholder="RESTORE"
          />
        </Field>
        {restoreError && <div className="info-banner">{restoreError}</div>}
      </Modal>
    </div>
  );
}
