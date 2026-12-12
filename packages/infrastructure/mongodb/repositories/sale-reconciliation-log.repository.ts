import { getMongoDb } from '../src/mongo-connection';
import type { SaleReconciliationEntry, SaleReconciliationPort } from '@packages/application-sales';

/**
 * Append-only record of every sale totals reconciliation.
 *
 * Blocked attempts are kept so a refusal at the counter can be investigated
 * afterwards, with the sale's identity and the four figures that disagreed.
 * Notes on sales that proceeded (rounding absorbed, exempt lines, unknown cost)
 * are kept so the books can explain themselves months later.
 */
/**
 * The stored shape. `_id` is derived from the sale rather than generated, so a
 * retried write for the same attempt cannot append a second row and turn one
 * refusal at the counter into two in the log.
 */
interface SaleReconciliationDocument {
  _id: string;
  [field: string]: unknown;
}

export class MongoSaleReconciliationLog implements SaleReconciliationPort {
  async record(entry: SaleReconciliationEntry): Promise<void> {
    const db = await getMongoDb();
    await db.collection<SaleReconciliationDocument>('sale_reconciliation_log').insertOne({
      _id: `${entry.companyId}:${entry.clientTxnId}:${entry.recordedAt}`,
      company_id: entry.companyId,
      branch_id: entry.branchId,
      cashier_id: entry.cashierId,
      client_txn_id: entry.clientTxnId,
      outcome: entry.outcome,
      subtotal_piasters: entry.subtotalPiasters,
      discount_total_piasters: entry.discountTotalPiasters,
      tax_total_piasters: entry.taxTotalPiasters,
      grand_total_piasters: entry.grandTotalPiasters,
      issues: entry.issues,
      recorded_at: new Date(entry.recordedAt),
    });
  }
}
