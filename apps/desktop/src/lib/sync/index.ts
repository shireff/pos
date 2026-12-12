/**
 * The sync loop, running on the shop's machine.
 *
 * The engine had an outbox, a drainer, an inbox, a processor, a replica store and
 * three transports, and nothing in either app ever constructed them: the desktop's
 * `syncSlice` had its push and pull removed with a note that the transport was not
 * wired yet, and it never was. So a change made in the master panel reached the
 * server's outbox and stopped there.
 *
 * This module is the missing composition root. It builds the loop over the local
 * database, starts it once per app lifetime, and reports honestly when it cannot:
 * no tenant row yet (a fresh install has nothing to sync) or no relay configured
 * (there is nowhere to talk to). Silence is what got us here, so every "not
 * running" has a reason attached.
 *
 * It is deliberately not company-specific. The loop moves whatever the events
 * name, so the next synced collection needs no change here.
 */
import type { Db } from 'mongodb';
import { SyncLoop } from '@packages/application-sync';
import type { SyncTransport, TransportKind } from '@packages/application-sync';
import {
  MongoConflictRepository,
  MongoIdempotencyStore,
  MongoInboxRepository,
  MongoOutboxRepository,
  MongoReplicaStore,
  WebSocketTransport,
} from '@packages/infrastructure-sync';

/** Where the relay is, and who this device is. Both come from the build/runtime. */
export interface DesktopSyncConfig {
  /** The relay's WebSocket URL, or null when this build has none configured. */
  readonly relayUrl: string | null;
  readonly deviceId: string;
}

export type DesktopSyncIdleReason = 'no-tenant-row' | 'no-relay-configured';

export interface DesktopSyncStatus {
  readonly running: boolean;
  readonly transport: TransportKind | null;
  readonly companyId: string | null;
  readonly reason?: DesktopSyncIdleReason;
}

function env(): Record<string, string | undefined> {
  return ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ??
    {}) as Record<string, string | undefined>;
}

/**
 * The relay URL this build was given.
 *
 * Empty means the build has no relay. That is a real state, not an error: a shop
 * running entirely offline is supported, and the loop stays down until one is
 * configured rather than pretending to sync.
 */
export function resolveSyncConfig(): DesktopSyncConfig {
  const relayUrl = env().VITE_SYNC_RELAY_URL?.trim() || process.env.SYNC_RELAY_URL?.trim() || null;
  const deviceId = process.env.DEVICE_ID?.trim() || 'desktop';
  return { relayUrl: relayUrl && relayUrl.length > 0 ? relayUrl : null, deviceId };
}

/** The tenant this install belongs to: the row's own id, read locally. */
async function localCompanyId(db: Db): Promise<string | null> {
  const row = await db
    .collection<{ _id: string; is_deleted?: boolean }>('companies')
    .findOne({ is_deleted: { $ne: true } } as never);
  return row ? String(row._id) : null;
}

/**
 * Builds the loop over the local database and the given transport.
 *
 * Exported for tests and for a caller that already holds a transport (a LAN peer
 * channel, a Supabase channel), so the wiring is one function rather than a second
 * copy of it per transport.
 */
export function buildDesktopSyncLoop(input: {
  db: Db;
  companyId: string;
  deviceId: string;
  transport: SyncTransport;
}): SyncLoop {
  return new SyncLoop({
    companyId: input.companyId,
    deviceId: input.deviceId,
    transport: input.transport,
    inbox: new MongoInboxRepository(input.db),
    idempotency: new MongoIdempotencyStore(input.db),
    replica: new MongoReplicaStore(input.db),
    conflicts: new MongoConflictRepository(input.db),
    outbox: new MongoOutboxRepository(input.db),
  });
}

let started: { loop: SyncLoop; status: DesktopSyncStatus } | null = null;

/**
 * Starts the loop, once. A second call returns the running status instead of
 * starting a second subscription that would apply every event twice.
 */
export async function startDesktopSync(
  db: Db,
  config: DesktopSyncConfig = resolveSyncConfig(),
): Promise<DesktopSyncStatus> {
  if (started) return started.status;

  const companyId = await localCompanyId(db);
  if (!companyId) {
    const status: DesktopSyncStatus = {
      running: false,
      transport: null,
      companyId: null,
      reason: 'no-tenant-row',
    };
    started = { loop: buildDesktopSyncLoop({ db, companyId: '', deviceId: config.deviceId, transport: noTransport() }), status };
    started.loop.stop();
    return status;
  }

  if (!config.relayUrl) {
    const status: DesktopSyncStatus = {
      running: false,
      transport: null,
      companyId,
      reason: 'no-relay-configured',
    };
    started = {
      loop: buildDesktopSyncLoop({ db, companyId, deviceId: config.deviceId, transport: noTransport() }),
      status,
    };
    return status;
  }

  const transport = new WebSocketTransport({ url: config.relayUrl, deviceId: config.deviceId });
  const loop = buildDesktopSyncLoop({ db, companyId, deviceId: config.deviceId, transport });
  loop.start();
  const status: DesktopSyncStatus = { running: true, transport: transport.kind, companyId };
  started = { loop, status };

  // One pass straight away, so a device that was closed over a change catches up
  // on what it missed without waiting for the next tick.
  await loop.syncOnce();
  return status;
}

/** Stops the loop. The transport is the caller's to close. */
export function stopDesktopSync(): void {
  started?.loop.stop();
  started = null;
}

/** What the app can show: running or not, and why not. */
export function desktopSyncStatus(): DesktopSyncStatus | null {
  return started?.status ?? null;
}

/**
 * A transport that carries nothing, for the states where the loop must not start
 * (no tenant row, no relay). It exists so the composition stays one shape instead
 * of branching into nulls, and it is never subscribed to.
 */
function noTransport(): SyncTransport {
  return {
    kind: 'websocket',
    async send() {
      return undefined;
    },
    receive() {
      return () => undefined;
    },
    async close() {
      return undefined;
    },
  };
}
