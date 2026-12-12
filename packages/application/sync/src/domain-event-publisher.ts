import { HybridLogicalClock } from '@packages/shared-kernel';
import type { DomainEventBase, EventBus } from '@packages/shared-kernel';
import { SyncEvent, isFieldLevelSyncEvent } from '@packages/domain-sync';
import type { OutboxStore } from './ports/engine.ports';

/**
 * DomainEventPublisher is the port every bounded context uses to publish its
 * domain events.
 *
 * It exists because the application layer owns interfaces and infrastructure
 * owns implementations (EXECUTION_RULES §4), and because a command handler
 * should not have to know what an outbox or an event bus is. A handler takes
 * this port, calls publish once after its primary write commits, and is done.
 *
 * Publishing is awaited and not fire-and-forget: a rejection is a real failure
 * the caller must surface, because a silently dropped event is a lost
 * notification and a replica that never converges.
 */
export interface DomainEventPublisher {
  publish(events: readonly DomainEventBase[], companyId: string): Promise<void>;
}

/**
 * DomainEventPublisherAdapter is the single publication path, and it fans out to
 * the two mechanisms this codebase already has rather than introducing a third:
 *
 * 1. The durable sync outbox. `OutboxDrainer`, the inbox and the conflict
 *    recorder in this package already replicate whatever lands in the outbox, so
 *    a published event becomes replicable with no further work.
 * 2. The in-process `EventBus`, which is what the notification dispatcher and
 *    projection workers subscribe to (Notifications.md §1, BR-NOT-001).
 *
 * The outbox is written first. If the append fails the event never reached the
 * bus either, so an in-process subscriber can never observe an event that a
 * peer device will not eventually receive.
 *
 * The device identity and clock are held here, per device, and injected at the
 * composition root. The clock advances once per event so that events from one
 * command share a causal position and later commands sort after them, which is
 * what the Class B merge services depend on. The `EventBus` is injected rather
 * than taken from the `eventBus` singleton: EXECUTION_RULES §4 forbids service
 * locators, and a singleton would make the bus untestable and shared across
 * tenants in the same process.
 *
 * The outbox row is what the client's inbox applies, and the inbox addresses a
 * document by `payload.entityType`, `payload.entityId` and `payload.fields` (each
 * field a `{ value, hlc }` state). An event that declares its replicated document
 * (FieldLevelSyncEvent) therefore gets those three keys as well as the envelope.
 * Without them a published event is a record of a change that no peer can apply,
 * which is how a setting written on the server stayed on the server.
 */
export class DomainEventPublisherAdapter implements DomainEventPublisher {
  private clock: HybridLogicalClock;

  public constructor(
    private readonly bus: EventBus,
    private readonly outbox: OutboxStore,
    private readonly deviceId: string,
    initialClock?: HybridLogicalClock,
  ) {
    this.clock = initialClock ?? HybridLogicalClock.generateInitial(deviceId);
  }

  public async publish(
    events: readonly DomainEventBase[],
    companyId: string,
  ): Promise<void> {
    for (const event of events) {
      this.clock = this.clock.advance();

      await this.outbox.append(
        SyncEvent.create({
          eventType: event.constructor.name,
          payload: {
            eventId: event.eventId,
            aggregateId: event.aggregateId,
            aggregateType: event.aggregateType,
            occurredAt: event.occurredAt,
            event,
            ...DomainEventPublisherAdapter.replicationPayload(event, this.clock),
          },
          hlcTimestamp: this.clock,
          deviceId: this.deviceId,
          companyId,
        }),
      );

      await this.bus.publish(event);
    }
  }

  /**
   * The field-level part of the outbox payload, empty for an event that does not
   * replicate a document.
   *
   * Every field of one event shares the event's clock: they were written together,
   * so they are one causal position, and a merge must not prefer one over another
   * because of the order they happen to be listed in.
   */
  private static replicationPayload(
    event: DomainEventBase,
    clock: HybridLogicalClock,
  ): Record<string, unknown> {
    if (!isFieldLevelSyncEvent(event)) return {};

    const { entityType, entityId, fields } = event.syncTarget;
    return {
      entityType,
      entityId,
      fields: Object.fromEntries(
        Object.entries(fields).map(([name, value]) => [name, { value, hlc: clock }]),
      ),
    };
  }
}

/**
 * Discards every event. Use it at a composition root where a bounded context has
 * no outbox wired yet, so that the absence of publication is an explicit,
 * greppable decision instead of an accidental consequence of a null check buried
 * in a handler.
 */
export class NoopDomainEventPublisher implements DomainEventPublisher {
  public async publish(
    _events: readonly DomainEventBase[],
    _companyId: string,
  ): Promise<void> {
    // Intentionally empty: this composition root does not publish yet.
  }
}
