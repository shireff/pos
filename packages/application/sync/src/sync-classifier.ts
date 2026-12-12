import { SyncEvent } from '@packages/domain-sync';
import { ALL_SYNC_CLASSIFICATIONS, getSyncClass, type SyncClass } from './sync-classification';

/**
 * Collections whose replication is conflict-free by construction (Class A):
 * event-sourced with commutative signed-quantity deltas or pure append-only.
 * Everything else uses per-field HLC merge (Class B).
 *
 * Derived from the classification table rather than listed again here. These six
 * names used to be the only record of Class A anywhere, so this module and
 * sync-classification.ts disagreed about every one of them.
 */
export const CLASS_A_COLLECTIONS = new Set<string>(
  ALL_SYNC_CLASSIFICATIONS.filter((d) => d.syncClass === 'A').map((d) => d.collection),
);

/** Returns the collection an event mutates, taken from its payload. */
export function eventCollection(event: SyncEvent): string {
  const payload = (event.payload ?? {}) as { entityType?: string; collection?: string };
  return payload.entityType ?? payload.collection ?? 'unknown';
}

/** Classifies a sync event as Class A (append-only / commutative) or Class B (HLC merge). */
export function classifyEvent(event: SyncEvent): SyncClass {
  return getSyncClass(eventCollection(event));
}
