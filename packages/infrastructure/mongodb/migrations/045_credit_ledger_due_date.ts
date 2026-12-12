import { Db } from 'mongodb';

/**
 * A credit charge carries the date it is due.
 *
 * 008_customers_schema set `additionalProperties: false` on
 * credit_ledger_entries and did not declare a due date, so a charge on account
 * had nowhere to say when it should be paid. Without it there is no ageing and
 * no statement a customer would accept.
 *
 * Additive only: one optional property. Payments and adjustments simply do not
 * set it.
 */
const COLLECTION = 'credit_ledger_entries';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  if (properties.due_date) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, due_date: { bsonType: ['date', 'null'] } },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Dropping the property would invalidate every charge that recorded a due
  // date, so rollback is deliberately a no-op.
};
