import { Db } from 'mongodb';

/**
 * Phase 19 — make the sync backlog readable.
 *
 * Two separate problems on sync_inbox:
 *
 * 1. MongoInboxRepository.getPending() reads {status: 'pending'} sorted by
 *    received_at. The only declared index (012_sync_schema.ts) leads with
 *    company_id, which that query does not constrain, so the backlog read is a
 *    collection scan plus an in-memory sort — exactly the path a device coming
 *    back after weeks offline depends on.
 * 2. The same declared index is on device_id, but the collection stores the
 *    origin device as source_device_id (012_sync_schema.ts, schema property) and
 *    forbids unknown fields, so the device_id component can never match a
 *    document.
 *
 * This migration adds a pending-scan index and a corrected device-scoped index.
 * The broken one is left in place: removing an index on a live database belongs
 * behind a profiler check, not a phase migration.
 */
export const up = async (db: Db): Promise<void> => {
  const inbox = db.collection('sync_inbox');
  try {
    await inbox.createIndex({ status: 1, received_at: 1 }, { name: 'sync_inbox_pending' });
  } catch {
    // index may already exist
  }
  try {
    await inbox.createIndex(
      { company_id: 1, source_device_id: 1, status: 1, received_at: 1 },
      { name: 'sync_inbox_company_source_device' },
    );
  } catch {
    // index may already exist
  }
};

export const down = async (db: Db): Promise<void> => {
  const inbox = db.collection('sync_inbox');
  for (const name of ['sync_inbox_pending', 'sync_inbox_company_source_device']) {
    try {
      await inbox.dropIndex(name);
    } catch {
      // index already gone
    }
  }
};
