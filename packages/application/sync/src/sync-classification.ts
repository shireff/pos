/**
 * Sync classification for the Purchasing bounded context.
 *
 * Phase 15 (Sync) defines two merge strategies for replicated collections:
 *
 *  - Class A (append-only): events are never overwritten. Conflicting writes
 *    are stored as additional events; the latest wins only by ordering, never
 *    by mutation. Used for goods receipt lines — a receipt is an immutable
 *    fact and must survive concurrent edits across devices.
 *
 *  - Class B (field-level HLC merge): header fields carry a Hybrid Logical
 *    Clock timestamp; the transaction with the later HLC wins per field, and
 *    concurrent edits on the same field are surfaced as a manual conflict.
 *    Used for purchase order headers and supplier invoices.
 *
 * This module is the single source of truth consumed by the sync engine and
 * the migration runner so replication behaviour cannot silently drift.
 */

export type SyncClass = 'A' | 'B';

export interface SyncClassDefinition {
  collection: string;
  syncClass: SyncClass;
  description: string;
}

export const PURCHASING_SYNC_CLASSIFICATIONS: SyncClassDefinition[] = [
  {
    collection: 'purchase_orders',
    syncClass: 'B',
    description:
      'Class B — field-level HLC merge for mutable header fields (status, notes, expectedDeliveryDate).',
  },
  {
    collection: 'purchase_order_lines',
    syncClass: 'B',
    description: 'Class B — follows the parent purchase order header lifecycle.',
  },
  {
    collection: 'goods_receipts',
    syncClass: 'A',
    description: 'Class A — receipt events are append-only and never overwritten.',
  },
  {
    collection: 'goods_receipt_lines',
    syncClass: 'A',
    description:
      'Class A — append-only receipt events; never overwritten (BR-SUP-002 discrepancies must be preserved).',
  },
  {
    collection: 'goods_receipt_discrepancies',
    syncClass: 'A',
    description: 'Class A — discrepancy records are immutable facts.',
  },
  {
    collection: 'supplier_invoices',
    syncClass: 'B',
    description: 'Class B — field-level HLC merge for invoice header fields.',
  },
];

/**
 * Catalog context (Phase 04 - Categories & Units).
 *
 * Both collections were already treated as Class B by the default in
 * getSyncClass below, and migration 005 already adds hlc_timestamp to them. The
 * gap was that neither fact was declared anywhere: the behaviour was a
 * consequence of the default, so nothing recorded the decision and a change to
 * that default would have silently reclassified them.
 */
export const CATALOG_SYNC_CLASSIFICATIONS: SyncClassDefinition[] = [
  {
    collection: 'categories',
    syncClass: 'B',
    description:
      'Class B - field-level HLC merge for name, parentId, sortOrder and archive state.',
  },
  {
    collection: 'units',
    syncClass: 'B',
    description: 'Class B - field-level HLC merge for unit name, symbol and conversion factor.',
  },
];

/**
 * Inventory and audit context.
 *
 * These six were only ever declared in sync-classifier.ts, as a bare Set, which
 * meant the two classification modules disagreed: getSyncClass() here defaulted
 * every one of them to Class B while classifyEvent() called them Class A.
 * Whichever module a caller happened to import decided the merge strategy for
 * six collections. They are declared here now, and sync-classifier.ts derives
 * its set from this table, so there is one answer.
 *
 * All six are Class A: append-only facts, or commutative signed-quantity deltas
 * that converge regardless of application order.
 */
export const INVENTORY_SYNC_CLASSIFICATIONS: SyncClassDefinition[] = [
  {
    collection: 'stock_items',
    syncClass: 'A',
    description: 'Class A - stock levels are a projection of commutative signed deltas.',
  },
  {
    collection: 'stock_movement_events',
    syncClass: 'A',
    description: 'Class A - append-only movement log (EXECUTION_RULES section 5).',
  },
  {
    collection: 'stock_transfers',
    syncClass: 'A',
    description: 'Class A - transfer events are never overwritten.',
  },
  {
    collection: 'stock_transfer_lines',
    syncClass: 'A',
    description: 'Class A - transfer lines follow their parent transfer.',
  },
  {
    collection: 'loyalty_points',
    syncClass: 'A',
    description: 'Class A - points accrue as commutative deltas.',
  },
  {
    collection: 'audit_entries',
    syncClass: 'A',
    description: 'Class A - append-only audit trail (EXECUTION_RULES section 5).',
  },
];

/** Every declared classification. The sync engine and the migration runner both read this. */
export const ALL_SYNC_CLASSIFICATIONS: SyncClassDefinition[] = [
  ...PURCHASING_SYNC_CLASSIFICATIONS,
  ...CATALOG_SYNC_CLASSIFICATIONS,
  ...INVENTORY_SYNC_CLASSIFICATIONS,
];

/**
 * Collections that need an hlc_timestamp field to be mergeable per field.
 * Migration 005 reads this list, so the schema and the classifier cannot drift
 * apart without a test failing.
 *
 * Read that migration before adding a collection here. It does not merge the new
 * field into the collection's own validator: it re-applies `unitsSchemaWithHlc()`
 * to whatever is on this list. Adding a collection therefore rewrites that
 * collection's schema to the units shape on a fresh install. `companies` is Class B
 * by the default below and deliberately absent for that reason — its merge state
 * travels per field in the event payload, which is what the client reads — and the
 * next Class B collection needs 005 fixed first, not another entry.
 */
export const HLC_MERGE_COLLECTIONS: readonly string[] = ALL_SYNC_CLASSIFICATIONS.filter(
  (definition) => definition.syncClass === 'B',
).map((definition) => definition.collection);

const BY_COLLECTION = new Map<string, SyncClassDefinition>(
  ALL_SYNC_CLASSIFICATIONS.map((d) => [d.collection, d]),
);

/** Returns the sync class for a collection, defaulting to Class B (HLC merge). */
export function getSyncClass(collection: string): SyncClass {
  return BY_COLLECTION.get(collection)?.syncClass ?? 'B';
}

/** True when the collection is append-only (Class A) and must never be mutated in place. */
export function isAppendOnly(collection: string): boolean {
  return getSyncClass(collection) === 'A';
}

/** True when the collection uses field-level HLC merge (Class B). */
export function usesFieldLevelHlc(collection: string): boolean {
  return getSyncClass(collection) === 'B';
}
