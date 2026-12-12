import { Db } from 'mongodb';

/**
 * Phase 19 — index the field the stock-movement report actually filters on.
 *
 * MongoReportStockMovementRepository.findByCompanyWarehouseDateRange filters
 * {company_id, warehouse_id, created_at: {$gte, $lte}}, and every stock movement
 * document is written with created_at by MongoStockMovementEventRepository.append.
 * The declared index (005_inventory_schema.ts) is on occurred_at instead, so the
 * range is not served.
 *
 * Additive only. The 005 index is left in place: dropping an index on a live
 * database should follow a profiler check, not a phase migration.
 *
 * Note for whoever runs this against a real database: the 005 schema lists
 * occurred_at as required but does not declare it in properties while setting
 * additionalProperties: false, so a document may be unable to satisfy that
 * validator at all. That is a schema question this migration does not answer —
 * verify it with a single insert before relying on either field.
 */
export const up = async (db: Db): Promise<void> => {
  try {
    await db
      .collection('stock_movement_events')
      .createIndex(
        { company_id: 1, warehouse_id: 1, created_at: 1 },
        { name: 'stock_movements_company_warehouse_created' },
      );
  } catch {
    // index may already exist
  }
};

export const down = async (db: Db): Promise<void> => {
  try {
    await db
      .collection('stock_movement_events')
      .dropIndex('stock_movements_company_warehouse_created');
  } catch {
    // index already gone
  }
};
