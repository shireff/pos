import { Db } from 'mongodb';

/**
 * Phase 19/20 — make the stock_movement_events validator satisfiable.
 *
 * 005_inventory_schema requires `occurred_at` on every stock movement and, in
 * the same validator, sets `additionalProperties: false` without declaring
 * `occurred_at` in `properties`. No document can satisfy both rules, so every
 * append fails with "Document failed validation" (error 121) — which is what
 * happens on the first sale of a freshly provisioned database, where the
 * collection was created by 005 and has never held a document.
 *
 * The property is added here rather than by editing 005, because a database
 * that already ran 005 keeps the validator it was created with; the filename is
 * the applied-history key and editing it in place would change nothing for
 * those databases.
 *
 * Additive only: one property is declared. Nothing is dropped, and the
 * existing `required` list is left exactly as it was.
 */
const COLLECTION = 'stock_movement_events';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  if (properties.occurred_at) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, occurred_at: { bsonType: 'date' } },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Removing the property again would restore a validator no document can
  // satisfy, so rollback is deliberately a no-op.
};
