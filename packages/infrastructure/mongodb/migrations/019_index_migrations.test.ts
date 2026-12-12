import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import * as stockItemsIndex from './019_stock_items_warehouse_index';
import * as stockMovementIndex from './020_stock_movement_created_at_index';
import * as syncInboxIndex from './021_sync_inbox_backlog_index';

/**
 * These migrations are additive index changes. No MongoDB server is available in
 * the test environment, so the assertions are made against a recording stand-in
 * for Db: the point is to pin the exact key and name each migration creates (and
 * drops), not to prove the server accepts it. Running the migration against a
 * real database is still the only way to confirm the server side.
 */
interface Recorded {
  collection: string;
  key?: Record<string, number>;
  name?: string;
  dropped?: string;
}

function recordingDb(): { db: Db; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const db = {
    collection(name: string) {
      return {
        createIndex: vi.fn(async (key: Record<string, number>, options?: { name?: string }) => {
          calls.push({ collection: name, key, name: options?.name });
          return options?.name ?? 'generated';
        }),
        dropIndex: vi.fn(async (dropped: string) => {
          calls.push({ collection: name, dropped });
          return undefined;
        }),
      };
    },
  } as unknown as Db;
  return { db, calls };
}

describe('Phase 19 index migrations', () => {
  it('019 indexes stock_items by warehouse_id first', async () => {
    const { db, calls } = recordingDb();
    await stockItemsIndex.up(db);

    expect(calls).toEqual([
      {
        collection: 'stock_items',
        key: { warehouse_id: 1, product_id: 1, variant_id: 1 },
        name: 'stock_items_warehouse_product',
      },
    ]);
  });

  it('020 indexes stock_movement_events on created_at, not occurred_at', async () => {
    const { db, calls } = recordingDb();
    await stockMovementIndex.up(db);

    expect(calls).toEqual([
      {
        collection: 'stock_movement_events',
        key: { company_id: 1, warehouse_id: 1, created_at: 1 },
        name: 'stock_movements_company_warehouse_created',
      },
    ]);
    expect(Object.keys(calls[0].key ?? {})).not.toContain('occurred_at');
  });

  it('021 adds a pending-scan index and a source_device_id index on sync_inbox', async () => {
    const { db, calls } = recordingDb();
    await syncInboxIndex.up(db);

    expect(calls).toEqual([
      {
        collection: 'sync_inbox',
        key: { status: 1, received_at: 1 },
        name: 'sync_inbox_pending',
      },
      {
        collection: 'sync_inbox',
        key: { company_id: 1, source_device_id: 1, status: 1, received_at: 1 },
        name: 'sync_inbox_company_source_device',
      },
    ]);
    expect(JSON.stringify(calls)).not.toContain('device_id:');
  });

  it('rolls back exactly what each migration created', async () => {
    const stockItems = recordingDb();
    await stockItemsIndex.down(stockItems.db);
    expect(stockItems.calls).toEqual([
      { collection: 'stock_items', dropped: 'stock_items_warehouse_product' },
    ]);

    const stockMovements = recordingDb();
    await stockMovementIndex.down(stockMovements.db);
    expect(stockMovements.calls).toEqual([
      {
        collection: 'stock_movement_events',
        dropped: 'stock_movements_company_warehouse_created',
      },
    ]);

    const syncInbox = recordingDb();
    await syncInboxIndex.down(syncInbox.db);
    expect(syncInbox.calls).toEqual([
      { collection: 'sync_inbox', dropped: 'sync_inbox_pending' },
      { collection: 'sync_inbox', dropped: 'sync_inbox_company_source_device' },
    ]);
  });

  it('does not fail when the index is already present or already gone', async () => {
    const failing = {
      collection: () => ({
        createIndex: vi.fn(async () => {
          throw new Error('IndexOptionsConflict');
        }),
        dropIndex: vi.fn(async () => {
          throw new Error('IndexNotFound');
        }),
      }),
    } as unknown as Db;

    await expect(stockItemsIndex.up(failing)).resolves.toBeUndefined();
    await expect(stockMovementIndex.up(failing)).resolves.toBeUndefined();
    await expect(syncInboxIndex.up(failing)).resolves.toBeUndefined();
    await expect(stockItemsIndex.down(failing)).resolves.toBeUndefined();
    await expect(syncInboxIndex.down(failing)).resolves.toBeUndefined();
  });
});
