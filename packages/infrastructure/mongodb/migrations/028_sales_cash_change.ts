import { Db } from 'mongodb';

/**
 * Record what the customer tendered and the change handed back.
 *
 * 007_sales_schema typed every order property and set
 * `additionalProperties: false`, so a sale that takes a 100 note for an 87.50
 * bill has nowhere to write the 12.50 it gives back. Without those two numbers
 * the drawer cannot be reconciled: the shift's cash total would be the notes
 * received, not the notes that stayed in the tin.
 *
 * Additive only: two optional integer properties are declared. The existing
 * `required` list is untouched, so documents written before this migration
 * remain valid and read back as an exact tender with no change.
 */
const COLLECTION = 'orders';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  if (properties.tendered_piasters && properties.change_piasters) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: {
          ...properties,
          tendered_piasters: { bsonType: 'int', minimum: 0 },
          change_piasters: { bsonType: 'int', minimum: 0 },
        },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Dropping the properties would invalidate every order that recorded change,
  // so rollback is deliberately a no-op.
};
