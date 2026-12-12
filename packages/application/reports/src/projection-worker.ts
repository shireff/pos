import { EventBus, eventBus } from './event-bus';
import { OrderCompleted, ReturnApproved, ShiftSessionClosed } from '@packages/domain-sales';
import { StockMovementRecorded } from '@packages/domain-inventory';
import { getReportsRepos, type ShiftSummaryRollup } from './ports';
import { Identifier, sumQuantities } from '@packages/shared-kernel';
import {
  MongoOrderRepository,
  MongoReturnRepository,
  MongoWarehouseRepository,
  MongoStockMovementEventRepository,
  MongoShiftSessionRepository,
} from '@packages/infrastructure-mongodb';
import { getMongoDb } from '@packages/infrastructure-mongodb';
import type { MongoShiftSummaryRollupRepository } from './ports';
import {
  applyOrder,
  applyRefund,
  totalsFromDailyRollup,
  totalsToDailyRollup,
} from './rollups/sales-totals';
import {
  applyOrderToShift,
  closeShiftRollup,
  emptyShiftRollup,
  recordReturnOnShift,
  rollupFromOrders,
  type ShiftKey,
} from './rollups/shift-rollup';

export class ProjectionWorker {
  private readonly repos = getReportsRepos();
  private readonly processedEventIds: Set<string> = new Set();
  private readonly orderRepo: MongoOrderRepository;
  private readonly returnRepo: MongoReturnRepository;
  private readonly warehouseRepo: MongoWarehouseRepository;
  private readonly movementRepo: MongoStockMovementEventRepository;
  private readonly shiftSummaryRepo: MongoShiftSummaryRollupRepository;
  private readonly shiftRepo: MongoShiftSessionRepository;
  private unsubscribe: (() => void)[] = [];

  constructor(
    eventBusInstance: EventBus = eventBus,
    orderRepo?: MongoOrderRepository,
    returnRepo?: MongoReturnRepository,
    warehouseRepo?: MongoWarehouseRepository,
    movementRepo?: MongoStockMovementEventRepository,
    shiftSummaryRepo?: MongoShiftSummaryRollupRepository,
    shiftRepo?: MongoShiftSessionRepository,
  ) {
    this.orderRepo = orderRepo ?? new MongoOrderRepository();
    this.returnRepo = returnRepo ?? new MongoReturnRepository();
    this.warehouseRepo = warehouseRepo ?? new MongoWarehouseRepository();
    this.movementRepo = movementRepo ?? new MongoStockMovementEventRepository();
    this.shiftSummaryRepo = shiftSummaryRepo ?? this.repos.shiftSummaryRepo;
    this.shiftRepo = shiftRepo ?? new MongoShiftSessionRepository();

    this.unsubscribe.push(
      eventBusInstance.subscribe<OrderCompleted>('OrderCompleted', (event) =>
        this.handleOrderCompleted(event),
      ),
    );
    this.unsubscribe.push(
      eventBusInstance.subscribe<ReturnApproved>('ReturnApproved', (event) =>
        this.handleReturnApproved(event),
      ),
    );
    this.unsubscribe.push(
      eventBusInstance.subscribe<StockMovementRecorded>('StockMovementRecorded', (event) =>
        this.handleStockMovementRecorded(event),
      ),
    );
    this.unsubscribe.push(
      eventBusInstance.subscribe<ShiftSessionClosed>('ShiftSessionClosed', (event) =>
        this.handleShiftSessionClosed(event),
      ),
    );
  }

  stop(): void {
    for (const unsub of this.unsubscribe) {
      unsub();
    }
    this.unsubscribe = [];
  }

  private async ensureIdempotent(eventId: string): Promise<boolean> {
    if (this.processedEventIds.has(eventId)) {
      return false;
    }
    this.processedEventIds.add(eventId);
    return true;
  }

  private async getOrderCompanyBranch(orderId: string): Promise<{ companyId: string; branchId: string } | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('orders').findOne({ _id: orderId });
    if (!doc) return null;
    return { companyId: doc.company_id.toString(), branchId: doc.branch_id.toString() };
  }

  /**
   * The shift an order belongs to, and its row if one already exists.
   *
   * The row lookup needs only what the order carries, so the hot path (an order
   * during a shift) is one read and one write. The shift session is read only
   * when the row has to be created, because that is the first moment the float
   * and the open time are needed.
   */
  private async openShiftRow(order: {
    companyId: string;
    branchId: string;
    cashierId: string;
    shiftSessionId: string | null;
    createdAt: string;
  }): Promise<{ key: ShiftKey; existing: ShiftSummaryRollup | null } | null> {
    if (!order.shiftSessionId) return null;
    const identity = {
      companyId: order.companyId,
      branchId: order.branchId,
      shiftSessionId: order.shiftSessionId,
      cashierId: order.cashierId,
    };
    const existing = await this.shiftSummaryRepo.findByShift(identity);
    if (existing) {
      return {
        key: {
          ...identity,
          openedAt: existing.openedAt,
          openingCashPiasters: existing.openingCashPiasters,
        },
        existing,
      };
    }
    const session = await this.shiftRepo.findById(order.shiftSessionId);
    return {
      key: {
        ...identity,
        openedAt: session?.openedAt ?? order.createdAt,
        openingCashPiasters: session?.openingCashPiasters ?? 0,
      },
      existing: null,
    };
  }

  private async handleOrderCompleted(event: OrderCompleted): Promise<void> {
    if (!(await this.ensureIdempotent(event.eventId))) return;
    const order = await this.orderRepo.findById(event.aggregateId, event.companyId);
    if (!order) return;
    const date = event.occurredAt.slice(0, 10);

    const existing = await this.repos.dailySalesRollupRepo.findByCompanyBranchDate(
      order.companyId,
      order.branchId,
      date,
    );
    const totals = applyOrder(totalsFromDailyRollup(existing), order);
    const figures = totalsToDailyRollup(totals);
    await this.repos.dailySalesRollupRepo.upsert({
      id: existing?.id ?? Identifier.generate(),
      companyId: order.companyId,
      branchId: order.branchId,
      date,
      ...figures,
    });

    // The same order, folded into its shift by the same function. A shift's
    // row is created by its first tender and updated by the rest.
    const shift = await this.openShiftRow(order);
    if (!shift) return;
    const base = shift.existing ?? emptyShiftRollup(shift.key, Identifier.generate());
    await this.shiftSummaryRepo.save(applyOrderToShift(base, order));
  }

  private async handleReturnApproved(event: ReturnApproved): Promise<void> {
    if (!(await this.ensureIdempotent(event.eventId))) return;
    const orderContext = await this.getOrderCompanyBranch(event.originalOrderId);
    if (!orderContext) return;
    const date = event.occurredAt.slice(0, 10);
    const existing = await this.repos.dailySalesRollupRepo.findByCompanyBranchDate(
      orderContext.companyId,
      orderContext.branchId,
      date,
    );
    if (existing) {
      const totals = applyRefund(totalsFromDailyRollup(existing), {
        amountPiasters: event.refundAmountPiasters,
      });
      await this.repos.dailySalesRollupRepo.upsert({
        id: existing.id,
        companyId: orderContext.companyId,
        branchId: orderContext.branchId,
        date,
        ...totalsToDailyRollup(totals),
      });
    }

    // A refund paid back out of a shift's drawer belongs in that shift's row,
    // including which tender it left through, so counted cash is compared with
    // the cash the shift should still hold.
    const order = await this.orderRepo.findById(event.originalOrderId, event.companyId);
    if (!order) return;
    const shift = await this.openShiftRow(order);
    // No row yet means the projection never saw this shift's tenders. The close
    // backfill folds the shift's approved returns from its orders, so the refund
    // is not lost by skipping it here.
    if (!shift?.existing) return;
    const returnEntity = await this.returnRepo.findById(event.aggregateId);
    await this.shiftSummaryRepo.save(
      recordReturnOnShift(shift.existing, {
        amountPiasters: event.refundAmountPiasters,
        tenderType: returnEntity?.refundMethod ?? null,
      }),
    );
  }

  private async handleStockMovementRecorded(event: StockMovementRecorded): Promise<void> {
    if (!(await this.ensureIdempotent(event.eventId))) return;
    const warehouse = await this.warehouseRepo.findById(event.warehouseId);
    if (!warehouse) return;
    const companyId = warehouse.companyId;
    const snapshotDate = event.occurredAt.slice(0, 10);
    const existingArray = await this.repos.inventoryValuationRepo.findByCompanyWarehouseDate(
      companyId,
      event.warehouseId,
      snapshotDate,
    );
    const existing = existingArray[0] ?? null;
    if (existing) {
      await this.repos.inventoryValuationRepo.upsert({
        id: existing.id,
        companyId,
        warehouseId: event.warehouseId,
        productId: event.productId,
        variantId: event.variantId,
        batchId: event.batchId,
        quantityOnHand: sumQuantities([existing.quantityOnHand, event.quantity]),
        costPricePiasters: existing.costPricePiasters,
        totalValuePiasters: existing.totalValuePiasters,
        snapshotDate,
      });
    } else {
      await this.repos.inventoryValuationRepo.upsert({
        id: Identifier.generate(),
        companyId,
        warehouseId: event.warehouseId,
        productId: event.productId,
        variantId: event.variantId,
        batchId: event.batchId,
        quantityOnHand: event.quantity,
        costPricePiasters: 0,
        totalValuePiasters: 0,
        snapshotDate,
      });
    }
  }

  private async handleShiftSessionClosed(event: ShiftSessionClosed): Promise<void> {
    if (!(await this.ensureIdempotent(event.eventId))) return;
    const date = event.occurredAt.slice(0, 10);
    const existing = await this.repos.employeePerformanceRepo.findByCompanyBranchEmployeeDate(
      event.companyId,
      event.branchId,
      event.cashierId,
      date,
    );
    if (existing) {
      await this.repos.employeePerformanceRepo.upsert({
        id: existing.id,
        companyId: event.companyId,
        branchId: event.branchId,
        employeeId: event.cashierId,
        shiftSessionId: event.aggregateId,
        date,
        ordersHandled: existing.ordersHandled,
        totalSalesPiasters: existing.totalSalesPiasters,
        totalReturnsPiasters: existing.totalReturnsPiasters,
        returnRate: existing.returnRate,
      });
    } else {
      await this.repos.employeePerformanceRepo.upsert({
        id: Identifier.generate(),
        companyId: event.companyId,
        branchId: event.branchId,
        employeeId: event.cashierId,
        shiftSessionId: event.aggregateId,
        date,
        ordersHandled: 0,
        totalSalesPiasters: 0,
        totalReturnsPiasters: 0,
        returnRate: 0,
      });
    }

    await this.settleShiftSummary(event);
  }

  /**
   * Writes the closed shift's float and counted cash onto its row.
   *
   * A shift whose tenders the projection never saw (the app was off, the row was
   * added after the sales) gets its figures from the orders that belong to it, so
   * a closed shift is never left showing zero takings while the daily report for
   * the same day shows the sales.
   */
  private async settleShiftSummary(event: ShiftSessionClosed): Promise<void> {
    const session = await this.shiftRepo.findById(event.aggregateId);
    const key: ShiftKey = {
      companyId: event.companyId,
      branchId: event.branchId,
      shiftSessionId: event.aggregateId,
      cashierId: event.cashierId,
      openedAt: session?.openedAt ?? event.occurredAt,
      openingCashPiasters: session?.openingCashPiasters ?? 0,
    };

    const existing = await this.shiftSummaryRepo.findByShift(key);
    let rollup: ShiftSummaryRollup;
    if (existing) {
      rollup = existing;
    } else {
      const orders = await this.orderRepo.findByShiftSession(event.aggregateId);
      rollup = rollupFromOrders(key, Identifier.generate(), orders);
    }

    await this.shiftSummaryRepo.save(
      closeShiftRollup(rollup, {
        closingCashPiasters: event.closingCashPiasters,
        closedAt: session?.closedAt ?? event.occurredAt,
      }),
    );
  }
}

let workerInstance: ProjectionWorker | null = null;

export function getProjectionWorker(): ProjectionWorker {
  if (!workerInstance) {
    workerInstance = new ProjectionWorker();
  }
  return workerInstance;
}
