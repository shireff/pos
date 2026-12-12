import { Db } from 'mongodb';

/**
 * Makes the barcode index unique only for rows that have a barcode.
 *
 * `{ company_id, barcode }` was unique and sparse. Sparse does not mean what the
 * catalog assumed: a compound sparse index still indexes a document that has one
 * of the keys, with the missing key stored as null. So the first product without a
 * barcode took the (company, null) slot, and every later product in the same
 * company failed with E11000 on company_id_1_barcode_1.
 *
 * Barcodes belong to variants, and most products have none, so the index becomes
 * partial: only rows whose barcode is a string are constrained, and those must
 * still be unique per company.
 */
const COLLECTIONS = ['products', 'product_variants'] as const;

export const up = async (db: Db): Promise<void> => {
  for (const name of COLLECTIONS) {
    const existing = await db.listCollections({ name }).toArray();
    if (existing.length === 0) continue;

    // The schema manifest is recorded against a stand-in Db that answers
    // listCollections but has no index API. There is nothing to migrate there,
    // and the manifest records the index this migration creates by name.
    const collection = db.collection(name) as unknown as { indexes?: () => Promise<unknown[]> };
    if (typeof collection.indexes !== 'function') continue;

    const indexes = (await collection.indexes()) as Array<{
      key: Record<string, unknown>;
      unique?: boolean;
      partialFilterExpression?: Record<string, unknown>;
    }>;
    const hasOld = indexes.some((index) => {
      const key = index.key;
      return key.company_id === 1 && key.barcode === 1 && index.unique === true;
    });
    if (hasOld) {
      await db.command({ dropIndexes: name, index: { company_id: 1, barcode: 1 } });
    }

    const hasNew = indexes.some(
      (index) =>
        index.partialFilterExpression &&
        (index.key as Record<string, unknown>).company_id === 1 &&
        (index.key as Record<string, unknown>).barcode === 1,
    );
    if (!hasNew) {
      await db.collection(name).createIndex(
        { company_id: 1, barcode: 1 },
        {
          unique: true,
          partialFilterExpression: { barcode: { $type: 'string' } },
          name: 'company_id_1_barcode_1',
        },
      );
    }
  }
};

export const down = async (db: Db): Promise<void> => {
  // The partial index stays: the sparse one rejected every product without a barcode.
};
