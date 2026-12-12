import { CollectionInfo, Db } from 'mongodb';

/**
 * A customer may have no email and no note.
 *
 * The original validator declared both as plain strings while the customer
 * aggregate stores null when the shop leaves them empty, so recording a
 * customer without an email — which is what a till does all day — failed
 * validation and answered 500. The field is genuinely optional: the record is
 * complete without it, and the tax identity a standard invoice needs is not
 * affected.
 */
export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db.listCollections({ name: 'customers' }).toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties) return;

  const email = schema.properties.email as { bsonType?: unknown } | undefined;
  const notes = schema.properties.notes as { bsonType?: unknown } | undefined;
  const emailNullable = Array.isArray(email?.bsonType) && email.bsonType.includes('null');
  const notesNullable = Array.isArray(notes?.bsonType) && notes.bsonType.includes('null');
  if (emailNullable && notesNullable) return;

  await db.command({
    collMod: 'customers',
    validator: {
      $jsonSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          email: { bsonType: ['string', 'null'] },
          notes: { bsonType: ['string', 'null'] },
        },
      },
    },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};

export const down = async (_db: Db): Promise<void> => {
  // Nullable is the correct shape; there is nothing to tighten back.
};
