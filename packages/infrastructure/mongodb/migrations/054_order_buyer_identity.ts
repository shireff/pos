import { CollectionInfo, Db } from 'mongodb';

/**
 * Declares what the sale recorded about its document.
 *
 * `invoice_kind` says whether the sale was issued as a standard (B2B) tax
 * invoice or a simplified (B2C) one. `buyer` is the buyer's registered identity
 * as it stood when the sale completed — a copy, not a reference: an invoice
 * issued in March has to keep naming the buyer as they were in March even after
 * the customer record is edited.
 *
 * Both are optional: orders written before this migration were simplified, and
 * an anonymous sale has no buyer to record.
 */
export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db.listCollections({ name: 'orders' }).toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties || schema.properties.invoice_kind) return;

  await db.command({
    collMod: 'orders',
    validator: {
      $jsonSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          invoice_kind: { bsonType: 'string', enum: ['standard', 'simplified'] },
          buyer: { bsonType: ['object', 'null'] },
        },
      },
    },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};

export const down = async (_db: Db): Promise<void> => {
  // The fields stay: an order already carries the document it was issued as.
};
