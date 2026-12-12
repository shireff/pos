import { Order } from '@packages/domain-sales';
import { StockItem, StockMovementEvent, type Batch, type StockItemProps } from '@packages/domain-inventory';
import { TaxRule } from '@packages/domain-tax';
import type { TaxRuleFilter, TaxRuleRepository } from '@packages/application-tax';
import type {
  BatchRepository,
  LoyaltyPort,
  OrderFilter,
  OrderRepository,
  StockItemRepository,
  StockMovementEventRepository,
} from '@packages/application-sales';
import type { CatalogEntry } from './benchmark-dataset';

/**
 * In-memory implementations of the ports CreateSaleCommand depends on.
 *
 * They exist so the sale path can be timed in isolation: no MongoDB round trip,
 * no HTTP, no UI. Every repository call is recorded, so a run shows how much of
 * the measured time is spent in the adapters and how much in the command and
 * domain rules above them. The numbers these adapters produce are not a
 * substitute for a measurement against a real MongoDB instance.
 */

export type SaleRepositoryOperation =
  | 'order.findById'
  | 'order.findByClientTxnId'
  | 'order.findByCompany'
  | 'order.findByShiftSession'
  | 'order.save'
  | 'stockItem.findByWarehouseAndProduct'
  | 'stockItem.save'
  | 'stockMovement.append'
  | 'taxRule.findByCompany';

export interface OperationStat {
  operation: SaleRepositoryOperation;
  calls: number;
  totalMs: number;
  meanMs: number;
}

export class RepositoryCallRecorder {
  private readonly totals = new Map<SaleRepositoryOperation, { calls: number; totalMs: number }>();

  public record(operation: SaleRepositoryOperation, durationMs: number): void {
    const current = this.totals.get(operation) ?? { calls: 0, totalMs: 0 };
    current.calls += 1;
    current.totalMs += durationMs;
    this.totals.set(operation, current);
  }

  /** Per-operation totals, heaviest first. */
  public snapshot(): OperationStat[] {
    return [...this.totals.entries()]
      .map(([operation, { calls, totalMs }]) => ({
        operation,
        calls,
        totalMs: Math.round(totalMs * 1000) / 1000,
        meanMs: calls === 0 ? 0 : Math.round((totalMs / calls) * 1000) / 1000,
      }))
      .sort((a, b) => b.totalMs - a.totalMs);
  }

  public reset(): void {
    this.totals.clear();
  }
}

function timed<T>(
  recorder: RepositoryCallRecorder,
  operation: SaleRepositoryOperation,
  run: () => T,
): T {
  const started = performance.now();
  try {
    return run();
  } finally {
    recorder.record(operation, performance.now() - started);
  }
}

export const BENCHMARK_COMPANY_ID = 'company-bench-0001';
export const BENCHMARK_BRANCH_ID = 'branch-bench-0001';
export const BENCHMARK_WAREHOUSE_ID = 'warehouse-bench-0001';
export const BENCHMARK_TAX_RATE_BASIS_POINTS = 1400; // Egypt standard VAT, 14%

/**
 * Immutable input for building a sale store: the stock snapshot and the order
 * history are created once and shared, while each store instance gets its own
 * mutable maps. That is what makes a cold pass (fresh store per sale) cheap
 * enough to run 100 times without the setup cost landing inside the measured
 * window.
 */
export interface SaleStoreTemplate {
  stockItems: StockItemProps[];
  historyOrders: Order[];
  taxRules: TaxRule[];
}

export interface SaleStoreTemplateOptions {
  catalog: readonly CatalogEntry[];
  /** Number of prior completed orders already in the order collection. */
  historicalOrders: number;
  /** Units on hand for every seeded stock item. */
  stockOnHand: number;
  random: () => number;
}

export function buildSaleStoreTemplate(options: SaleStoreTemplateOptions): SaleStoreTemplate {
  const { catalog, historicalOrders, stockOnHand, random } = options;

  const stockItems: StockItemProps[] = catalog.map((entry, index) => ({
    id: `stock-${String(index + 1).padStart(6, '0')}`,
    companyId: BENCHMARK_COMPANY_ID,
    productId: entry.productId,
    variantId: entry.variantId,
    warehouseId: BENCHMARK_WAREHOUSE_ID,
    batchId: null,
    quantityOnHand: stockOnHand,
    reservedQuantity: 0,
    reorderPoint: Math.round(stockOnHand * 0.1),
    reorderQuantity: Math.round(stockOnHand * 0.5),
    updatedFromSequence: 0,
  }));

  const historyOrders: Order[] = [];
  for (let index = 0; index < historicalOrders; index += 1) {
    const lineCount = 1 + Math.floor(random() * 3);
    const lines = [];
    let subtotal = 0;
    for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
      const entry = catalog[Math.floor(random() * catalog.length)];
      const quantity = 1 + Math.floor(random() * 2);
      subtotal += entry.unitPricePiasters * quantity;
      lines.push({
        productVariantId: entry.variantId,
        batchId: null,
        quantity,
        unitPricePiasters: entry.unitPricePiasters,
        discountAmountPiasters: 0,
        taxAmountPiasters: 0,
        costSnapshotPiasters: entry.costPiasters,
      });
    }
    historyOrders.push(
      Order.complete({
        companyId: BENCHMARK_COMPANY_ID,
        branchId: BENCHMARK_BRANCH_ID,
        cashierId: 'cashier-bench-0001',
        customerId: null,
        clientTxnId: `history-txn-${String(index + 1).padStart(7, '0')}`,
        shiftSessionId: null,
        subtotalPiasters: subtotal,
        discountTotalPiasters: 0,
        taxTotalPiasters: 0,
        grandTotalPiasters: subtotal,
        lines,
        payments: [{ tenderType: 'cash', amountPiasters: subtotal, providerReference: null }],
      }),
    );
  }

  const taxRules = [
    TaxRule.create({
      companyId: BENCHMARK_COMPANY_ID,
      name: 'VAT 14%',
      rateBasisPoints: BENCHMARK_TAX_RATE_BASIS_POINTS,
      appliesTo: 'all',
      scopeIds: [],
      priority: 1,
      isActive: true,
    }),
  ];

  return { stockItems, historyOrders, taxRules };
}

export interface InMemorySaleStore {
  orderRepo: OrderRepository;
  stockItemRepo: StockItemRepository;
  stockMovementRepo: StockMovementEventRepository;
  batchRepo: BatchRepository;
  taxRuleRepo: TaxRuleRepository;
  loyaltyPort: LoyaltyPort;
  recorder: RepositoryCallRecorder;
  /** Order rows present in the store, including history. */
  orderCount(): number;
  stockItemCount(): number;
  stockMovementCount(): number;
}

function clientTxnKey(companyId: string, clientTxnId: string): string {
  return `${companyId}|${clientTxnId}`;
}

function stockKey(
  warehouseId: string,
  productId: string,
  variantId: string | null,
  batchId: string | null,
): string {
  return `${warehouseId}|${productId}|${variantId ?? ''}|${batchId ?? ''}`;
}

export function instantiateSaleStore(template: SaleStoreTemplate): InMemorySaleStore {
  const recorder = new RepositoryCallRecorder();

  const ordersById = new Map<string, Order>();
  const orderIdByClientTxn = new Map<string, string>();
  for (const order of template.historyOrders) {
    ordersById.set(order.id, order);
    orderIdByClientTxn.set(clientTxnKey(order.companyId, order.clientTxnId), order.id);
  }

  const stockItems = new Map<string, StockItem>();
  for (const props of template.stockItems) {
    stockItems.set(
      stockKey(props.warehouseId, props.productId, props.variantId, props.batchId),
      StockItem.reconstitute(props),
    );
  }

  const movements: StockMovementEvent[] = [];
  const movementsById = new Map<string, StockMovementEvent>();

  const orderRepo: OrderRepository = {
    findById: async (id: string) =>
      timed(recorder, 'order.findById', () => ordersById.get(id) ?? null),
    findByClientTxnId: async (clientTxnId: string, companyId: string) =>
      timed(recorder, 'order.findByClientTxnId', () => {
        const orderId = orderIdByClientTxn.get(clientTxnKey(companyId, clientTxnId));
        return orderId ? (ordersById.get(orderId) ?? null) : null;
      }),
    findByCompany: async (companyId: string, filter?: OrderFilter) =>
      timed(recorder, 'order.findByCompany', () =>
        [...ordersById.values()].filter(
          (order) =>
            order.companyId === companyId &&
            (!filter?.branchId || order.branchId === filter.branchId) &&
            (!filter?.cashierId || order.cashierId === filter.cashierId) &&
            (!filter?.status || order.status === filter.status),
        ),
      ),
    findByShiftSession: async (shiftSessionId: string) =>
      timed(recorder, 'order.findByShiftSession', () =>
        [...ordersById.values()].filter((order) => order.shiftSessionId === shiftSessionId),
      ),
    save: async (order: Order) => {
      timed(recorder, 'order.save', () => {
        ordersById.set(order.id, order);
        orderIdByClientTxn.set(clientTxnKey(order.companyId, order.clientTxnId), order.id);
      });
    },
  };

  const stockItemRepo: StockItemRepository = {
    findByWarehouseAndProduct: async (
      warehouseId: string,
      productId: string,
      variantId?: string | null,
      batchId?: string | null,
    ) =>
      timed(
        recorder,
        'stockItem.findByWarehouseAndProduct',
        () => stockItems.get(stockKey(warehouseId, productId, variantId ?? null, batchId ?? null)) ?? null,
      ),
    findByWarehouse: async (warehouseId: string) =>
      [...stockItems.values()].filter((item) => item.warehouseId === warehouseId),
    findByCompany: async (companyId: string) =>
      [...stockItems.values()].filter((item) => item.companyId === companyId),
    findBelowReorderPoint: async (companyId: string) =>
      [...stockItems.values()].filter(
        (item) => item.companyId === companyId && item.isBelowReorderPoint(),
      ),
    save: async (item: StockItem) => {
      timed(recorder, 'stockItem.save', () => {
        stockItems.set(stockKey(item.warehouseId, item.productId, item.variantId, item.batchId), item);
      });
    },
  };

  const stockMovementRepo: StockMovementEventRepository = {
    append: async (event: StockMovementEvent) => {
      timed(recorder, 'stockMovement.append', () => {
        movements.push(event);
        movementsById.set(event.id, event);
      });
    },
    findById: async (id: string) => movementsById.get(id) ?? null,
    findByWarehouseAndProduct: async (
      warehouseId: string,
      productId: string,
      variantId?: string | null,
      batchId?: string | null,
    ) =>
      movements.filter(
        (event) =>
          event.warehouseId === warehouseId &&
          event.productId === productId &&
          event.variantId === (variantId ?? null) &&
          event.batchId === (batchId ?? null),
      ),
    findByProduct: async (companyId: string, productId: string) =>
      movements.filter(
        (event) => event.companyId === companyId && event.productId === productId,
      ),
    findSince: async (deviceId: string, sequenceNo: number) => {
      // The benchmark sale path never replays the movement log; this store keeps
      // no per-device sequence, so nothing is ever returned here.
      void deviceId;
      void sequenceNo;
      return [];
    },
  };

  const batchRepo: BatchRepository = {
    findById: async (): Promise<Batch | null> => null,
    findByVariantAndWarehouse: async () => [],
    findExpiring: async () => [],
    findExpired: async () => [],
    save: async () => undefined,
  };

  const taxRuleRepo: TaxRuleRepository = {
    findById: async () => null,
    findByCompany: async (companyId: string, filter?: TaxRuleFilter) =>
      timed(recorder, 'taxRule.findByCompany', () =>
        template.taxRules.filter(
          (rule) =>
            rule.companyId === companyId &&
            (filter?.isActive === undefined || rule.isActive === filter.isActive),
        ),
      ),
    save: async () => undefined,
  };

  const loyaltyPort: LoyaltyPort = {
    accrueOnSale: async () => undefined,
    reverseOnReturn: async () => undefined,
  };

  return {
    orderRepo,
    stockItemRepo,
    stockMovementRepo,
    batchRepo,
    taxRuleRepo,
    loyaltyPort,
    recorder,
    orderCount: () => ordersById.size,
    stockItemCount: () => stockItems.size,
    stockMovementCount: () => movements.length,
  };
}
