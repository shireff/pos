import { SupplierUsage, SupplierUsagePort } from '@packages/application-purchasing';
import { getMongoDb } from '../src/mongo-connection';

/**
 * Whether anything in the company names a supplier.
 *
 * The four collections here are every place a supplier is referenced: the
 * purchase order a shop raises, the invoice the vendor sends, the ledger the
 * balance is kept in, and the price history the catalogue reads. A supplier
 * named by any of them is archived rather than deleted, so those documents keep
 * reading after the shop stops buying from the vendor.
 *
 * The count is a countDocuments with a limit of one, not a fetch: the question is
 * yes or no, and a supplier with four hundred purchases does not need to load
 * them to answer it.
 */
export class MongoSupplierUsageRepository implements SupplierUsagePort {
  async usage(supplierId: string, companyId: string): Promise<SupplierUsage> {
    const db = await getMongoDb();
    const scope = { supplier_id: supplierId, company_id: companyId };

    const collections = [
      'purchase_orders',
      'supplier_invoices',
      'supplier_ledger_entries',
      'supplier_price_history',
    ];

    for (const name of collections) {
      const count = await db.collection<any>(name).countDocuments(scope, { limit: 1 });
      if (count > 0) return { documents: count, isUsed: true };
    }

    return { documents: 0, isUsed: false };
  }
}
