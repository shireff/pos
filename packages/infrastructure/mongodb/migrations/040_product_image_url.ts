import { Db } from 'mongodb';

/**
 * An item's picture.
 *
 * The products validator forbids properties it does not declare, so without this
 * the image would be dropped (or the write refused) the first time a cashier added
 * an item with a photo. The field is merged into the existing validator rather than
 * replacing it, for the same reason as every other additive migration here: a
 * replacement would un-declare whatever another lane added since.
 *
 * Nullable on purpose. An item without a picture is normal, and null is how
 * "no picture" is stored — not an empty string, which a screen would try to load.
 */
const COLLECTION = 'products';

const NEW_PROPERTIES = {
  image_url: { bsonType: ['string', 'null'], maxLength: 512_000 },
} as const;

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  const missing = Object.fromEntries(
    Object.entries(NEW_PROPERTIES).filter(([key]) => !properties[key]),
  );
  if (Object.keys(missing).length === 0) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, ...missing },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Removing the property would make every stored picture invalid to the
  // validator, so rollback is deliberately a no-op.
};
