import { getMongoDb } from './cloud-db';

/**
 * What the goods on a sale line cost the shop, at the moment of the sale.
 *
 * The order line carries this figure and nothing reads it again: a return reverses
 * what the sale posted, so it has to use the cost of the batch that was actually
 * consumed (or the variant's cost when the line names no batch), not today's cost
 * and not a second lookup at return time. A product whose cost changes next month
 * must not rewrite what last month's sale cost.
 *
 * A line whose cost is unknown stays 0 and is not guessed: the sale still happens,
 * and a return of that line is refused rather than posted with a made-up number.
 */
export interface CostLookupLine {
  batchId?: string | null;
  productVariantId: string;
}

export interface CostLookup {
  /** The cost of the batch the line took, when it names one. */
  batchCost: (batchId: string) => number | null;
  /** The variant's own cost, used when the line carries no batch. */
  variantCost: (variantId: string) => number | null;
}

export async function readCosts(
  companyId: string,
  lines: readonly CostLookupLine[],
): Promise<CostLookup> {
  const batchIds = [...new Set(lines.map((line) => line.batchId).filter((id): id is string => Boolean(id)))];
  const variantIds = [...new Set(lines.map((line) => line.productVariantId))];
  const batchCosts = new Map<string, number>();
  const variantCosts = new Map<string, number>();
  if (lines.length === 0) {
    return { batchCost: () => null, variantCost: () => null };
  }

  const db = await getMongoDb();
  if (batchIds.length > 0) {
    const batches = await db
      .collection<{ _id: unknown; company_id?: unknown; cost_price_piasters?: unknown }>('batches')
      .find({ _id: { $in: batchIds as never[] }, company_id: companyId })
      .toArray();
    for (const batch of batches) {
      const cost = batch.cost_price_piasters;
      if (typeof cost === 'number') batchCosts.set(String(batch._id), cost);
    }
  }
  const variants = await db
    .collection<{ _id: unknown; company_id?: unknown; cost_price_piasters?: unknown }>('product_variants')
    .find({ _id: { $in: variantIds as never[] }, company_id: companyId })
    .toArray();
  for (const variant of variants) {
    const cost = variant.cost_price_piasters;
    if (typeof cost === 'number') variantCosts.set(String(variant._id), cost);
  }

  return {
    batchCost: (batchId) => batchCosts.get(batchId) ?? null,
    variantCost: (variantId) => variantCosts.get(variantId) ?? null,
  };
}

/** The cost one line carries: the batch it took, else its variant, else unknown. */
export function costFor(line: CostLookupLine, costs: CostLookup): number {
  const fromBatch = line.batchId ? costs.batchCost(line.batchId) : null;
  if (fromBatch !== null && fromBatch > 0) return fromBatch;
  const fromVariant = costs.variantCost(line.productVariantId);
  return fromVariant !== null && fromVariant > 0 ? fromVariant : 0;
}
