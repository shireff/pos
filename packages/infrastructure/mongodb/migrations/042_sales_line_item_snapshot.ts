import { Db } from 'mongodb';

/**
 * Backfills the item name and SKU onto order lines and return lines.
 *
 * The sale path now writes the item's name onto the line at the moment of sale,
 * so an invoice or a credit note says what was sold in the words of that day.
 * Rows written before that carry only a variant id. This fills them from the
 * catalogue where the variant still exists, and leaves the id where it does not:
 * a name invented today for a product deleted last year would be worse than the
 * id, because it would look like a record and be a guess.
 *
 * Idempotent: it only touches rows that have no name yet, so a second run is a
 * no-op.
 */
export const up = async (db: Db): Promise<void> => {
  const variants = await db
    .collection<{ _id: unknown; product_id: unknown; sku?: string }>('product_variants')
    .find({}, { projection: { _id: 1, product_id: 1, sku: 1 } })
    .toArray();
  if (variants.length === 0) return;

  const productIds = [...new Set(variants.map((variant) => String(variant.product_id)))];
  const products = await db
    .collection<{ _id: unknown; name?: string }>('products')
    .find({ _id: { $in: productIds as never[] } }, { projection: { _id: 1, name: 1 } })
    .toArray();
  const names = new Map(products.map((product) => [String(product._id), (product.name ?? '').trim()]));

  for (const collection of ['order_lines', 'return_lines']) {
    const target = db.collection(collection);
    for (const variant of variants) {
      const name = names.get(String(variant.product_id));
      if (!name) continue;
      await target.updateMany(
        {
          product_variant_id: String(variant._id),
          $or: [{ product_name: { $exists: false } }, { product_name: '' }],
        },
        { $set: { product_name: name, sku: variant.sku ?? null } },
      );
    }
  }
};

/**
 * Nothing to undo.
 *
 * The backfill only adds a name to rows that had none; reversing it would delete
 * information that came from the catalogue and cannot be told apart afterwards
 * from a name the sale wrote itself. A migration that cannot be reversed safely
 * says so rather than pretending.
 */
export const down = async (_db: Db): Promise<void> => {
  /* deliberately empty */
};
