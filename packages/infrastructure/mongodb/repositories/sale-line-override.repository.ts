import { getMongoDb } from '../src/mongo-connection';
import type { SaleLineOverridePort, SaleLineOverrideRecord } from '@packages/application-sales';

/**
 * Append-only record of every price or quantity a cashier changed on a sale.
 *
 * This is an authority record as much as an audit one: it says who changed what
 * from which value to which, and when, and it is never updated. The original
 * value stays even after the line is edited again, so the history of a line
 * reads in order instead of collapsing into its last state.
 */
export class MongoSaleLineOverrideRepository implements SaleLineOverridePort {
  async append(record: SaleLineOverrideRecord): Promise<void> {
    const db = await getMongoDb();
    await db.collection('sale_line_overrides').insertOne({
      _id: record.id,
      company_id: record.companyId,
      branch_id: record.branchId,
      order_id: record.orderId,
      client_txn_id: record.clientTxnId,
      product_variant_id: record.productVariantId,
      field: record.field,
      original_value: record.originalValue,
      new_value: record.newValue,
      overridden_by_user_id: record.overriddenByUserId,
      reason: record.reason,
      occurred_at: new Date(record.occurredAt),
    });
  }
}
