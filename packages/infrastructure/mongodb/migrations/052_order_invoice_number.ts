import { CollectionInfo, Db } from 'mongodb';

/**
 * Declares the invoice number the customer reads.
 *
 * The printed document showed the order's UUID where an invoice number goes: a
 * fiscal document needs a number from a series, sequential and without gaps, and
 * the id is an internal identity. The sale now allocates the number from a
 * per-company, per-branch counter when the sale completes and stores it here.
 *
 * Optional, because orders written before the series have none.
 */
export const up = async (db: Db): Promise<void> => {
  // listCollections is typed as CollectionInfo | a name/type pick, and only the
  // full document carries the options we are amending.
  const [existing] = (await db
    .listCollections({ name: 'orders' })
    .toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties || schema.properties.invoice_number) return;

  await db.command({
    collMod: 'orders',
    validator: {
      $jsonSchema: {
        ...schema,
        properties: { ...schema.properties, invoice_number: { bsonType: ['string', 'null'] } },
      },
    },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};

export const down = async (_db: Db): Promise<void> => {
  // The field stays: an order already carries the number it was printed with.
};
