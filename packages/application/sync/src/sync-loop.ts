import { SyncConflict } from '@packages/domain-sync';
import {
  ConflictStore,
  IdempotencyStore,
  InboxStore,
  OutboxStore,
  ReplicaStore,
  SyncTransport,
} from './ports/engine.ports';
import { InboxProcessor, ProcessResult } from './inbox-processor';
import { OutboxDrainer } from './outbox-drainer';
import { BacklogPaginator, BacklogSource } from './backlog-paginator';

/**
 * SyncLoop is the running device: the piece that turns the sync engine's parts
 * into something that actually moves data while the app is open.
 *
 * The engine had every part already — outbox, drainer, inbox, processor, replica
 * store, transports — and nothing that ran them. No app instantiated a transport,
 * nothing appended to the inbox, so an event written on the server sat in the
 * outbox and the shop's row never changed. That is what this class is for, and it
 * is deliberately entity-agnostic: it moves whatever the events name, so the next
 * synced collection needs no new loop and no new transport.
 *
 * Two directions, because a device both produces and receives:
 *
 *  - **Inbound.** `start()` subscribes to the transport, and every event that
 *    arrives is appended to the durable inbox first (a crash between arrival and
 *    apply leaves it queued rather than lost). `syncOnce()` then applies the
 *    inbox to the local replica, merging per field.
 *  - **Outbound.** `syncOnce()` drains this device's own outbox to the relay, for
 *    changes made here.
 *
 * `catchUp()` is the third case, a device that was off for a while: it pulls the
 * backlog into the inbox in bounded pages instead of asking the relay to replay
 * everything in one push.
 *
 * The loop does not decide when to run. A caller drives it (a timer, a wake, a
 * connectivity change, a test), which keeps it free of timers and of any opinion
 * about how often the shop's machine should talk to the cloud.
 */
export interface SyncLoopDeps {
  readonly companyId: string;
  readonly deviceId: string;
  readonly transport: SyncTransport;
  readonly inbox: InboxStore;
  readonly idempotency: IdempotencyStore;
  readonly replica: ReplicaStore;
  readonly conflicts: ConflictStore;
  /** This device's own outbox. Omitted by a device that only reads. */
  readonly outbox?: OutboxStore;
  /** Where to pull a backlog from after a long offline period, when configured. */
  readonly backlog?: BacklogSource;
  readonly onConflictDetected?: (conflict: SyncConflict) => void;
  /** Called after each applied batch, so a screen can show what changed. */
  readonly onApplied?: (result: ProcessResult) => void;
}

export class SyncLoop {
  private unsubscribe: (() => void) | null = null;
  private processor: InboxProcessor | null = null;

  public constructor(private readonly deps: SyncLoopDeps) {}

  public get running(): boolean {
    return this.unsubscribe !== null;
  }

  /**
   * Begins receiving. Idempotent: a second call is a no-op rather than a second
   * subscription, so a screen that mounts twice cannot apply every event twice.
   */
  public start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.deps.transport.receive((event) => {
      // Durable first. The processor applies whatever is in the inbox, so an event
      // that arrives and is not yet applied is still on disk for the next pass.
      void this.deps.inbox.append(event);
    });
  }

  /**
   * One pass: push what this device changed, then apply what it has received.
   *
   * Outbound first because it is the cheaper side and because a device that has
   * been offline should hand over its own work before spending time on everyone
   * else's.
   */
  public async syncOnce(): Promise<ProcessResult> {
    if (this.deps.outbox) {
      await new OutboxDrainer(this.deps.outbox, this.deps.transport).drain(this.deps.deviceId, '*');
    }

    const result = await this.inboxProcessor().processPending(this.deps.companyId);
    if (result.applied > 0) this.deps.onApplied?.(result);
    return result;
  }

  /** Pulls the backlog after `since` into the inbox. Returns how many arrived. */
  public async catchUp(since: string | null = null): Promise<number> {
    if (!this.deps.backlog) return 0;
    return new BacklogPaginator(this.deps.backlog, this.deps.inbox).catchUp(this.deps.companyId, since);
  }

  /** Stops receiving. The transport stays open: the caller owns its lifecycle. */
  public stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private inboxProcessor(): InboxProcessor {
    this.processor ??= new InboxProcessor({
      inbox: this.deps.inbox,
      idempotency: this.deps.idempotency,
      replica: this.deps.replica,
      conflicts: this.deps.conflicts,
      onConflictDetected: this.deps.onConflictDetected,
    });
    return this.processor;
  }
}
