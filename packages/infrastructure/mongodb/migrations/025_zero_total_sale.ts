import { Db } from 'mongodb';

/**
 * Allow a sale that totals zero.
 *
 * 007_sales_schema set `grand_total` to a minimum of 1, so a giveaway — a free
 * sample, a warranty replacement, a 100% discount — could not be recorded at
 * all. The cashier's only options were to charge a piaster or hand the goods
 * over outside the system, and the second one loses the stock movement, the
 * customer and the receipt.
 *
 * A zero-total sale is a real transaction: it moves stock, it prints a receipt
 * and it belongs in the day's books. Only the minimum changes; nothing else in
 * the validator is touched.
 */
const COLLECTION = 'orders';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, Record<string, unknown>>;
  const grandTotal = properties.grand_total;
  if (!grandTotal || grandTotal.minimum === 0) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: {
          ...properties,
          grand_total: { ...grandTotal, minimum: 0 },
        },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Restoring a minimum of 1 would invalidate every giveaway already recorded,
  // so rollback is deliberately a no-op.
};
