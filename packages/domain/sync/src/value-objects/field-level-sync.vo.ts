/**
 * A domain event whose change is a set of named fields on one replicated document.
 *
 * The sync engine replicates documents field by field: the client's inbox reads
 * `payload.entityType`, `payload.entityId` and `payload.fields` (each field a
 * `{ value, hlc }` state) and merges them into the row it holds. A domain event
 * that only names an aggregate cannot be applied by that engine, so publishing it
 * records the change for the audit trail and the in-process bus while the shop's
 * machine keeps reading what it had.
 *
 * An event declares its replicated document by implementing this interface. The
 * publisher turns the declaration into the field-level payload, adding the HLC of
 * the event, so a bounded context writes its event once and gets replication for
 * every field it names — no per-entity transport, and the next field a screen
 * gains is a new entry in the event's field map rather than new plumbing.
 *
 * `fields` carries values only. The clock belongs to the publisher, which owns the
 * device identity and advances one clock per event so that every field of one
 * command shares a causal position (Class B merge depends on that).
 */
export interface FieldLevelSyncTarget {
  /** The replicated collection, exactly as the client stores it (e.g. `companies`). */
  readonly entityType: string;
  /** The document's `_id` on both ends. */
  readonly entityId: string;
  /** The fields this event changed, with their new values. */
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface FieldLevelSyncEvent {
  readonly syncTarget: FieldLevelSyncTarget;
}

/**
 * True when the event declares a replicated document.
 *
 * Checked structurally rather than by `instanceof`, because events cross a
 * serialization boundary on the way to the outbox and a re-hydrated event is a
 * plain object.
 */
export function isFieldLevelSyncEvent(event: unknown): event is FieldLevelSyncEvent {
  if (!event || typeof event !== 'object') return false;
  const target = (event as { syncTarget?: unknown }).syncTarget;
  if (!target || typeof target !== 'object') return false;
  const { entityType, entityId, fields } = target as Record<string, unknown>;
  return (
    typeof entityType === 'string' &&
    entityType.length > 0 &&
    typeof entityId === 'string' &&
    entityId.length > 0 &&
    !!fields &&
    typeof fields === 'object' &&
    !Array.isArray(fields)
  );
}
