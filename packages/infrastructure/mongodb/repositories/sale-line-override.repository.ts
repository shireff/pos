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
/** The stored row: the record's own string id, not an ObjectId the driver mints. */
interface SaleLineOverrideRow {
  readonly _id: string;
  readonly company_id: string;
  readonly branch_id: string | null;
  readonly order_id: string;
  readonly client_txn_id: string;
  readonly product_variant_id: string;
  readonly field: string;
  readonly original_value: number;
  readonly new_value: number;
  readonly overridden_by_user_id: string;
  readonly reason: string | null;
  readonly occurred_at: Date;
}

export class MongoSaleLineOverrideRepository implements SaleLineOverridePort {
  async append(record: SaleLineOverrideRecord): Promise<void> {
    const db = await getMongoDb();
    const row: SaleLineOverrideRow = {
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
    };
    await db.collection<SaleLineOverrideRow>('sale_line_overrides').insertOne(row);
  }
}
