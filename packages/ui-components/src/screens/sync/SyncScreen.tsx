import { useEffect } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import { fetchConflicts, resolveConflict, type ConflictWinner } from '../../store/syncSlice';
import { ConflictResolutionPanel } from '../../sync/ConflictResolutionPanel';
import { useSessionPermissions } from '../../permissions/session-permissions';
import { useT } from '../../i18n';

/**
 * Sync status and the conflicts it cannot settle by itself, on one screen.
 *
 * Two facts decide what this screen may claim:
 *
 *  - A conflict is server state. Either client can list it and resolve it through
 *    the same two routes, so this part is identical on both shells and lives here.
 *  - A local replica is not. The desktop runs the sync loop over its own database
 *    and can say when it is not running and why. A phone with no local database
 *    has no loop to report, and this screen says so in words rather than showing a
 *    green light for something that is not happening.
 */
export type SyncIdleReason = 'no-tenant-row' | 'no-relay-configured' | 'not-started';

export interface SyncLoopView {
  readonly running: boolean;
  /** Why it is not running, as a key the screen can say in the shop's language. */
  readonly reasonKey?: SyncIdleReason;
  readonly transport?: string | null;
}

export function SyncScreen({ loop }: { loop?: SyncLoopView }): React.ReactElement {
  const t = useT();
  const dispatch = useSharedDispatch();
  const permissions = useSessionPermissions();
  const conflicts = useSharedSelector((state) => state.sync.conflicts);
  const lastSyncAt = useSharedSelector((state) => state.sync.lastSyncAt);
  const pending = useSharedSelector((state) => state.sync.pendingEvents);
  const error = useSharedSelector((state) => state.sync.error);

  const mayView =
    permissions.can('sync.conflicts.view') || permissions.can('sync.conflicts.resolve');

  useEffect(() => {
    if (mayView) void dispatch(fetchConflicts({ status: 'unresolved' }));
  }, [dispatch, mayView]);

  const resolve = (id: string, winner: ConflictWinner) => {
    void dispatch(resolveConflict({ conflictId: id, winner }));
  };

  const unresolved = conflicts.filter((conflict) => conflict.status === 'unresolved');

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('sync.title')}</h1>
          <p className="page-subtitle">{t('sync.subtitle')}</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => void dispatch(fetchConflicts({ status: 'unresolved' }))}
        >
          {t('sync.refresh')}
        </button>
      </div>

      {!mayView && <div className="error-banner">{t('sync.noPermission')}</div>}
      {error && <div className="error-banner">{error}</div>}

      <div className="card" style={{ marginBlockEnd: 'var(--space-4)' }}>
        <div className="card-body">
          <p>
            {t('sync.lastSync')}: <span className="num">{lastSyncAt ? new Date(lastSyncAt).toLocaleString() : '—'}</span>
          </p>
          <p>
            {t('sync.pending')}: <span className="num">{pending.length}</span>
          </p>
          {loop ? (
            <p>
              {t('sync.loop')}:{' '}
              {loop.running
                ? t('sync.loopRunning')
                : `${t('sync.loopStopped')}${
                    loop.reasonKey ? ` — ${t(`sync.reason.${loop.reasonKey}`)}` : ''
                  }`}
            </p>
          ) : (
            // The phone has no local replica, so it has no loop to report. Saying
            // that plainly is the honest alternative to a status light for
            // something that never runs.
            <p className="section-label">{t('sync.noLocalReplica')}</p>
          )}
        </div>
      </div>

      <h2 className="card-title">{t('sync.conflicts')}</h2>
      {unresolved.length === 0 && <p className="page-subtitle">{t('sync.noConflicts')}</p>}
      {unresolved.map((conflict) => (
        <ConflictResolutionPanel
          key={conflict.id}
          conflict={{
            id: conflict.id,
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            field: conflict.field,
            localValue: conflict.localValue,
            remoteValue: conflict.remoteValue,
            status: conflict.status,
            createdAt: conflict.createdAt,
          }}
          onResolve={(id, winner) => resolve(id, winner)}
        />
      ))}
    </div>
  );
}
