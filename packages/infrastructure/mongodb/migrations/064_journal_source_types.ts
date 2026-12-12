import { Db } from 'mongodb';

/**
 * The entries validator knows five source types; the code has sixteen.
 *
 * 057_accounting_schema declared journal_entries.source_type as an enum of
 * sale, sale_reversal, receipt_voucher, payment_voucher and manual. Everything
 * added since - the shift float, the shift variance, a purchase, a purchase
 * return, a supplier payment, a stock write-off, a stock count - and the
 * delivery note's two postings are source types the code writes and the
 * database would refuse. The enum is widened to the whole list the domain
 * declares, so a document the product can post is a document the database
 * accepts.
 *
 * Additive: values are only added, never removed. A database that already holds
 * entries of one of these types is not touched.
 */
const COLLECTION = 'journal_entries';

const SOURCE_TYPES = [
  'sale',
  'sale_reversal',
  'receipt_voucher',
  'payment_voucher',
  'shift_open',
  'shift_close',
  'shift_variance',
  'sale_return',
  'purchase',
  'purchase_return',
  'supplier_payment',
  'stock_write_off',
  'stock_count',
  'delivery_note',
  'delivered_goods_invoice',
  'manual',
];

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, any>;
  const current = (properties.source_type?.enum ?? []) as string[];
  const widened = Array.from(new Set([...current, ...SOURCE_TYPES]));
  if (widened.length === current.length) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: {
          ...properties,
          source_type: { ...properties.source_type, enum: widened },
        },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Narrowing the enum would invalidate every entry of the added types, so
  // rollback is deliberately a no-op.
};
