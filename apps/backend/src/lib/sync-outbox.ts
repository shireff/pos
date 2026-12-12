/**
 * The one way to put an event in the sync outbox.
 *
 * There used to be two. `lib/outbox.ts` wrote `aggregate_type` and
 * `event_payload_json`; `MongoOutboxRepository` reads and writes `event_id`,
 * `payload`, `company_id`, `device_id` and `status`. The two shapes do not
 * overlap, so an event written the first way was invisible to every reader — and
 * the collection's own validator (migration 012) refuses that shape outright, so
 * those writes could not even land. Dead code that looks live is worse than no
 * code: it makes "this entity syncs" look true.
 *
 * The settled shape is the `SyncEvent` the engine already speaks, and this helper
 * is the seam for callers that hold a `Db` and an HLC rather than a domain event —
 * the catalog repositories, which snapshot a document they have just written.
 * Anything that has a domain event publishes it through `DomainEventPublisher`
 * instead, so it also reaches the in-process bus.
 *
 * The payload is the field-level one the client's inbox applies:
 * `{ entityType, entityId, fields: { <name>: { value, hlc } } }`. A producer that
 * forgets `entityType` produces an event nobody can apply, which is the defect
 * that made a setting written on the server stay on the server.
 */
import type { Db } from 'mongodb';
import { SyncEvent } from '@packages/domain-sync';
import type { HybridLogicalClock } from '@packages/shared-kernel';
import { MongoOutboxRepository } from '@packages/infrastructure-sync';

export interface FieldLevelSyncEventInput {
  readonly db: Db;
  readonly companyId: string;
  /** The collection on both ends, e.g. `categories`. */
  readonly entityType: string;
  readonly entityId: string;
  /** The domain event name, e.g. `CategoryUpdated`. */
  readonly eventType: string;
  readonly fields: Readonly<Record<string, unknown>>;
  /** The clock this write already advanced; every field of it shares the position. */
  readonly hlc: HybridLogicalClock;
  readonly deviceId?: string;
}

/** Appends one field-level change to the outbox. */
export async function appendFieldLevelSyncEvent(input: FieldLevelSyncEventInput): Promise<void> {
  const event = SyncEvent.create({
    eventType: input.eventType,
    payload: {
      entityType: input.entityType,
      entityId: input.entityId,
      fields: Object.fromEntries(
        Object.entries(input.fields).map(([name, value]) => [name, { value, hlc: input.hlc }]),
      ),
    },
    hlcTimestamp: input.hlc,
    deviceId: input.deviceId ?? 'server',
    companyId: input.companyId,
  });

  await new MongoOutboxRepository(input.db).append(event);
}
