import { Db } from 'mongodb';

/**
 * Phase 19 — index the stock_items lookup the POS sale path actually runs.
 *
 * MongoStockItemRepository.findByWarehouseAndProduct filters
 * {warehouse_id, product_id[, variant_id][, batch_id]}, and
 * MongoStockItemRepository.findByWarehouse filters {warehouse_id, is_deleted}.
 * Every stock_items index declared before this migration leads with company_id,
 * so neither query can use one and both scan the collection. This index leads
 * with warehouse_id, which is the field both queries constrain first.
 *
 * Additive only: nothing is dropped here. batch_id stays out of the key because
 * it is only present on the batch-tracked subset of sales; it is filtered after
 * the index seek.
 */
export const up = async (db: Db): Promise<void> => {
  try {
    await db
      .collection('stock_items')
      .createIndex(
        { warehouse_id: 1, product_id: 1, variant_id: 1 },
        { name: 'stock_items_warehouse_product' },
      );
  } catch {
    // index may already exist
  }
};

export const down = async (db: Db): Promise<void> => {
  try {
    await db.collection('stock_items').dropIndex('stock_items_warehouse_product');
  } catch {
    // index already gone
  }
};
