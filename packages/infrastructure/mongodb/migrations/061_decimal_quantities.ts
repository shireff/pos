import { CollectionInfo, Db } from 'mongodb';

/**
 * Lets a quantity be a decimal.
 *
 * A shop sells 1.25 kg of meat, 12.48 litres of fuel and weighed produce, so a
 * quantity is no longer a whole number (BR-XCT-009). The validators written when
 * every quantity was an integer still say `bsonType: 'int'`, and a validator is
 * not advice: it rejects the write. A weighed sale would have failed at the
 * order line, and the stock balance that follows it at the stock item, so the
 * shop would have been refused the sale it had already taken money for.
 *
 * Every quantity field is widened to accept an int or a double and keeps the
 * minimum it had, so existing whole-number rows stay valid and nothing loosens
 * beyond the field that had to change. Money is untouched: piasters stay int.
 *
 * Idempotent: a collection already widened is skipped, and a collection this
 * database does not have is left alone.
 */
interface FieldWidening {
  readonly collection: string;
  /** Property name in the stored document. */
  readonly field: string;
  /** The `minimum` the current validator declares, kept as it is. */
  readonly minimum: number;
}

const QUANTITY_FIELDS: readonly FieldWidening[] = [
  { collection: 'order_lines', field: 'quantity', minimum: 0 },
  { collection: 'return_lines', field: 'quantity', minimum: 0 },
  { collection: 'stock_movement_events', field: 'quantity', minimum: -Number.MAX_SAFE_INTEGER },
  { collection: 'stock_items', field: 'quantity_on_hand', minimum: 0 },
  { collection: 'stock_items', field: 'reserved_quantity', minimum: 0 },
  { collection: 'batches', field: 'quantity_remaining', minimum: 0 },
  { collection: 'inventory_valuation_snapshots', field: 'quantity_on_hand', minimum: 0 },
];

export const up = async (db: Db): Promise<void> => {
  for (const target of QUANTITY_FIELDS) {
    const [existing] = (await db
      .listCollections({ name: target.collection })
      .toArray()) as CollectionInfo[];
    const schema = existing?.options?.validator?.$jsonSchema;
    const property = schema?.properties?.[target.field];
    if (!schema?.properties || !property) continue;
    // Already widened, or not a number at all: nothing to do.
    if (property.bsonType !== 'int') continue;

    const widened: Record<string, unknown> = {
      ...property,
      bsonType: ['int', 'double'],
    };
    // A movement's quantity may be negative, and the validator for those fields
    // carries no minimum. Only keep a bound that was really there.
    if (property.minimum === undefined) delete widened.minimum;
    if (target.field === 'quantity' && target.collection === 'stock_movement_events') {
      delete widened.minimum;
    }

    await db.command({
      collMod: target.collection,
      validator: {
        $jsonSchema: {
          ...schema,
          properties: { ...schema.properties, [target.field]: widened },
        },
      },
      validationLevel: existing?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }
};

export const down = async (_db: Db): Promise<void> => {
  // The widening stays. Narrowing it back would reject the decimal rows a shop
  // has already written, which is a data loss dressed as a rollback.
};
