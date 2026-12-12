import { CollectionInfo, Db } from 'mongodb';

/**
 * The other side of the counter: a purchase and a transfer move decimals too.
 *
 * BR-XCT-009 made a sale quantity a decimal. A shop that sells 10.5 kg of meat
 * and cannot buy 10.5 kg from its supplier is half a feature: the purchase order
 * validator still says `bsonType: 'int'`, so the order is refused before it is
 * written, and the goods receipt and the transfer line behind it would refuse
 * the stock that follows. This widens the same fields on the buying side, to the
 * same int-or-double, keeping every minimum the validator already had.
 *
 * Money is untouched: unit prices and totals stay int piasters.
 *
 * Idempotent, like 061: a field already widened is skipped, a collection this
 * database does not have is left alone, and a field whose validator is missing
 * is not invented.
 */
interface FieldWidening {
  readonly collection: string;
  /** Property name in the stored document. */
  readonly field: string;
}

const QUANTITY_FIELDS: readonly FieldWidening[] = [
  { collection: 'purchase_order_lines', field: 'ordered_quantity' },
  { collection: 'purchase_order_lines', field: 'received_quantity' },
  { collection: 'goods_receipt_lines', field: 'received_quantity' },
  { collection: 'goods_receipt_discrepancies', field: 'expected_quantity' },
  { collection: 'goods_receipt_discrepancies', field: 'actual_quantity' },
  { collection: 'stock_transfer_lines', field: 'quantity_requested' },
  { collection: 'stock_transfer_lines', field: 'quantity_shipped' },
  { collection: 'stock_transfer_lines', field: 'quantity_received' },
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

    await db.command({
      collMod: target.collection,
      validator: {
        $jsonSchema: {
          ...schema,
          properties: {
            ...schema.properties,
            [target.field]: { ...property, bsonType: ['int', 'double'] },
          },
        },
      },
      validationLevel: existing?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }
};

export const down = async (_db: Db): Promise<void> => {
  // The widening stays: narrowing it would reject the decimal rows a shop has
  // already written, which is a data loss dressed as a rollback.
};
