import { Db } from 'mongodb';

/**
 * A customer carries the terms the shop gave them.
 *
 * The charge already records the date it is due (045), but nothing recorded the
 * agreement behind that date: a wholesaler's 30 days lived only in the head of
 * whoever typed the invoice. The terms now sit on the customer, so the due date
 * on every charge comes from the same place the statement and the ageing do.
 *
 * Additive and optional: an existing customer reads as zero days, which is cash
 * terms, exactly how the shop behaved before this field existed.
 */
const COLLECTION = 'customers';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  if (properties.credit_terms_days) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, credit_terms_days: { bsonType: ['int', 'long', 'null'] } },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Dropping the property would invalidate every customer whose terms are
  // recorded, so rollback is deliberately a no-op.
};
