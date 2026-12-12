import { CollectionInfo, Db } from 'mongodb';

/**
 * Declares orders.cashier_name: who rang the sale up, by name.
 *
 * The printed invoice carries the cashier line, and it was printing the user's
 * id. A document names a person; the name is snapshotted with the sale so a
 * reprint after a rename still shows the name it was issued under.
 */
export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db.listCollections({ name: 'orders' }).toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties || schema.properties.cashier_name) return;

  await db.command({
    collMod: 'orders',
    validator: {
      $jsonSchema: {
        ...schema,
        properties: { ...schema.properties, cashier_name: { bsonType: ['string', 'null'] } },
      },
    },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};

export const down = async (_db: Db): Promise<void> => {
  // The field stays: an order already carries the name it was printed with.
};
