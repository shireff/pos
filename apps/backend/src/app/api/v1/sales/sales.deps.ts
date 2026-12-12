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
import { CreateSaleCommand } from '@packages/application-sales';
import {
  MongoSaleReconciliationLog,
  MongoSaleLineOverrideRepository,
  MongoCustomerCreditPort,
  MongoInvoiceNumberAllocator,
} from '@packages/infrastructure-mongodb';
import { creditSalePolicy, lineOverridesEnabled, refundApprovalThresholdPiasters } from './sales.settings';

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

/**
 * The one way to build the sale command.
 *
 * Every path that takes money — the register, the quote conversion and now a
 * restaurant closing a table — builds the same command from the same
 * repositories. A second construction site is a second place for the tax rules,
 * the invoice series or the credit policy to be left out, so there is only this
 * one.
 */
export function buildCreateSaleCommand(repos: SalesRepos): CreateSaleCommand {
  return new CreateSaleCommand(
    repos.orderRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.batchRepo,
    null,
    null,
    repos.discountRepo,
    repos.couponRepo,
    repos.taxRuleRepo,
    new MongoSaleReconciliationLog(),
    repos.variantSnapshots,
    new MongoSaleLineOverrideRepository(),
    {
      getRefundApprovalThresholdPiasters: () => Promise.resolve(refundApprovalThresholdPiasters()),
      areLineOverridesEnabled: () => Promise.resolve(lineOverridesEnabled()),
    },
    new MongoCustomerCreditPort(() => creditSalePolicy()),
    undefined,
    // The number the customer reads comes from the shop's own series.
    new MongoInvoiceNumberAllocator(),
  );
}
