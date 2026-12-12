import {
  MongoOrderRepository,
  MongoReturnRepository,
  MongoShiftSessionRepository,
  MongoStockMovementEventRepository,
  MongoStockItemRepository,
  MongoBatchRepository,
  MongoWarehouseRepository,
  MongoPaymentTransactionRepository,
  MongoPaymentMethodRepository,
  MongoDiscountRepository,
  MongoCouponRepository,
  MongoTaxRuleRepository,
} from '@packages/infrastructure-mongodb';
import { MongoVariantSnapshotReader } from '../../../../lib/sales-variant-snapshot';
import type { OrderRepository } from '@packages/application-sales';
import { LedgerPostingOrderRepository } from '../../../../lib/accounting-sale-ledger';
import { getAccountingDeps } from '../../../../lib/accounting-deps';

export interface SalesRepos {
  /**
   * The interface, not the Mongo class: the sale path is decorated with the
   * ledger posting, and every caller only needs the contract.
   */
  orderRepo: OrderRepository;
  returnRepo: MongoReturnRepository;
  shiftRepo: MongoShiftSessionRepository;
  stockMovementRepo: MongoStockMovementEventRepository;
  stockItemRepo: MongoStockItemRepository;
  batchRepo: MongoBatchRepository;
  warehouseRepo: MongoWarehouseRepository;
  paymentTransactionRepo: MongoPaymentTransactionRepository;
  paymentMethodRepo: MongoPaymentMethodRepository;
  discountRepo: MongoDiscountRepository;
  couponRepo: MongoCouponRepository;
  taxRuleRepo: MongoTaxRuleRepository;
  variantSnapshots: MongoVariantSnapshotReader;
}

export function getSalesRepos(): SalesRepos {
  return {
    // Every sale written through this repository is posted to the ledger first:
    // the order cannot exist without its entry, on every path that sells.
    orderRepo: new LedgerPostingOrderRepository(
      new MongoOrderRepository(),
      getAccountingDeps().saleLedger,
      getAccountingDeps().undoPosting,
    ),
    returnRepo: new MongoReturnRepository(),
    shiftRepo: new MongoShiftSessionRepository(),
    stockMovementRepo: new MongoStockMovementEventRepository(),
    stockItemRepo: new MongoStockItemRepository(),
    batchRepo: new MongoBatchRepository(),
    warehouseRepo: new MongoWarehouseRepository(),
    paymentTransactionRepo: new MongoPaymentTransactionRepository(),
    paymentMethodRepo: new MongoPaymentMethodRepository(),
    discountRepo: new MongoDiscountRepository(),
    couponRepo: new MongoCouponRepository(),
    taxRuleRepo: new MongoTaxRuleRepository(),
    variantSnapshots: new MongoVariantSnapshotReader(),
  };
}

/**
 * Resolves the warehouse that stock movements for a sale/return are posted
 * against. Prefers the company's default warehouse, falling back to branchId.
 */
export async function resolveWarehouseId(
  repos: SalesRepos,
  companyId: string,
  fallbackId: string,
): Promise<string> {
  const def = await repos.warehouseRepo.findDefault(companyId);
  return def?.id ?? fallbackId;
}
