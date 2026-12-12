import { CollectionInfo, Db } from 'mongodb';

/**
 * Names the table a restaurant's bill was for, on the sale itself.
 *
 * The orders validator refuses any property it does not declare, so a sale that
 * carried the table was rejected with "Document failed validation" — found by
 * driving a table's bill to its close, not by reading the schema. The two fields
 * are nullable and optional: every sale written before this is a counter sale
 * that has no table, and it stays valid as it stands.
 *
 * The name is stored beside the id for the reason the customer's name is: the
 * printed document has to say the table the guests sat at, and a table renamed or
 * removed next month must not rewrite a bill already issued.
 */
const FIELDS = {
  table_id: { bsonType: ['string', 'null'] },
  table_name: { bsonType: ['string', 'null'] },
};

export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db
    .listCollections({ name: 'orders' })
    .toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties || schema.properties.table_id) return;

  await db.command({
    collMod: 'orders',
    validator: {
      $jsonSchema: { ...schema, properties: { ...schema.properties, ...FIELDS } },
    },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};

/**
 * Takes the two properties back out of the validator.
 *
 * The values on existing orders are left in place: an order that already names a
 * table is a bill a customer is holding, and rolling a migration back must not
 * rewrite a document that has been printed.
 */
export const down = async (db: Db): Promise<void> => {
  const [existing] = (await db
    .listCollections({ name: 'orders' })
    .toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties?.table_id) return;

  const { table_id: _id, table_name: _name, ...properties } = schema.properties;
  await db.command({
    collMod: 'orders',
    validator: { $jsonSchema: { ...schema, properties } },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};
