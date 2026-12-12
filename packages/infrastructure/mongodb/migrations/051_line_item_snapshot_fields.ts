import { Db } from 'mongodb';

/**
 * Declares the item snapshot on the lines that carry it.
 *
 * Migration 042 started writing the item's name and SKU onto order and return
 * lines so a receipt and a credit note can say what was sold in the words of that
 * day, and it backfilled the rows written before. It never declared the two fields
 * in the validators, which refuse properties they do not list - so every sale
 * failed with "Document failed validation" on order_lines, after the licence gate
 * had already said yes.
 *
 * The fields are added to whatever schema the collection carries now rather than
 * replacing it, so a collection with later changes keeps them.
 */
const COLLECTIONS = ['order_lines', 'return_lines'] as const;

export const up = async (db: Db): Promise<void> => {
  for (const name of COLLECTIONS) {
    const [existing] = await db.listCollections({ name }).toArray();
    const options = (existing as { options?: Record<string, any> } | undefined)?.options;
    const schema = options?.validator?.$jsonSchema;
    if (!schema?.properties) continue;
    if (schema.properties.product_name && schema.properties.sku) continue;

    const properties = {
      ...schema.properties,
      product_name: { bsonType: ['string', 'null'] },
      sku: { bsonType: ['string', 'null'] },
    };

    await db.command({
      collMod: name,
      validator: { $jsonSchema: { ...schema, properties } },
      validationLevel: options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }
};

export const down = async (_db: Db): Promise<void> => {
  // The fields stay: rows already hold the name they were sold under.
};
