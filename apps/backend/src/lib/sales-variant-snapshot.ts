/**
 * The catalogue read the sale path makes once, at the moment of sale.
 *
 * The answer is written onto the order line and never read again: an invoice has
 * to say what the customer bought, and a product renamed or deleted tomorrow must
 * not rewrite yesterday's document. Two queries for a whole sale, not one per
 * line.
 */
import type { VariantSnapshot, VariantSnapshotPort } from '@packages/application-sales';
import { getMongoDb } from './cloud-db';

export class MongoVariantSnapshotReader implements VariantSnapshotPort {
  public async findSnapshots(
    companyId: string,
    variantIds: readonly string[],
  ): Promise<Map<string, VariantSnapshot>> {
    const snapshots = new Map<string, VariantSnapshot>();
    if (variantIds.length === 0) return snapshots;
    const db = await getMongoDb();

    const variants = await db
      .collection<{ _id: unknown; product_id: unknown; sku?: string }>('product_variants')
      .find({ _id: { $in: variantIds as never[] } })
      .toArray();
    const productIds = [...new Set(variants.map((variant) => String(variant.product_id)))];
    const products = await db
      .collection<{ _id: unknown; name?: string; company_id?: unknown }>('products')
      .find({ _id: { $in: productIds as never[] }, company_id: companyId })
      .toArray();
    const names = new Map(products.map((product) => [String(product._id), product.name ?? '']));

    for (const variant of variants) {
      const name = names.get(String(variant.product_id));
      if (name === undefined) continue;
      snapshots.set(String(variant._id), {
        variantId: String(variant._id),
        name: name.trim() === '' ? String(variant._id) : name,
        sku: variant.sku ?? null,
      });
    }
    return snapshots;
  }
}
