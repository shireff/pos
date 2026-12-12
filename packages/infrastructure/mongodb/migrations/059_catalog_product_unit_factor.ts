import { Db } from 'mongodb';

/**
 * A product's own unit conversion may be a fraction.
 *
 * `product_units.conversion_factor_to_base` was declared int with a minimum of 1,
 * which is true of a carton of twelve and false of everything a shop weighs or
 * measures: half a kilo, half a metre, a gram against a kilogram. BSON stores
 * 0.001 as a double, so the write would have been refused with "Document failed
 * validation" the first time anyone gave a product a fractional unit — the same
 * refusal, and the same cause, as the units collection had for whole numbers
 * (fixed in the write, not here).
 *
 * The floor stays above zero: a factor of zero would make a unit that converts to
 * nothing, and every quantity on it would come out as zero.
 *
 * Merged into the existing validator rather than replacing it, as with every other
 * additive migration here.
 */
const COLLECTION = 'product_units';

const PROPERTY = {
  conversion_factor_to_base: { bsonType: ['int', 'double'], minimum: 0, exclusiveMinimum: true },
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  const [key, value] = Object.entries(PROPERTY)[0];
  if (JSON.stringify(properties[key]) === JSON.stringify(value)) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, [key]: value },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Narrowing the field back to an int would make every product unit below one
  // invalid to the validator, so rollback is deliberately a no-op, as in 040.
};
