import { piastersForQuantity } from '@packages/shared-kernel';
import { getMongoDb } from '@packages/infrastructure-mongodb';
import type { SalesTotals } from '../rollups/sales-totals';

export interface DailySalesRollup {
  id: string;
  companyId: string;
  branchId: string;
  date: string;
  grossRevenuePiasters: number;
  taxAmountPiasters: number;
  discountAmountPiasters: number;
  transactionCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MonthlySalesRollup {
  id: string;
  companyId: string;
  branchId: string;
  year: number;
  month: number;
  grossRevenuePiasters: number;
  taxAmountPiasters: number;
  discountAmountPiasters: number;
  transactionCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One shift's takings, keyed by the shift that earned them.
 *
 * Written as tenders land and settled when the shift closes, so the reports
 * layer answers a shift question from a row instead of re-summing the orders in
 * the POS flow.
 */
export interface ShiftSummaryRollup {
  id: string;
  companyId: string;
  branchId: string;
  shiftSessionId: string;
  cashierId: string;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt: string | null;
  /** The float the cashier started with, in piasters. */
  openingCashPiasters: number;
  /** What the cashier counted at close, in piasters; null until the drawer is counted. */
  closingCashPiasters: number | null;
  totals: SalesTotals;
  returnsCount: number;
  returnsTotalPiasters: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface InventoryValuationSnapshot {
  id: string;
  companyId: string;
  warehouseId: string;
  productId: string;
  variantId: string | null;
  batchId: string | null;
  quantityOnHand: number;
  costPricePiasters: number;
  totalValuePiasters: number;
  snapshotDate: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface EmployeePerformanceSnapshot {
  id: string;
  companyId: string;
  branchId: string;
  employeeId: string;
  shiftSessionId: string | null;
  date: string;
  ordersHandled: number;
  totalSalesPiasters: number;
  totalReturnsPiasters: number;
  returnRate: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerLoyaltySnapshot {
  id: string;
  companyId: string;
  customerId: string;
  tier: string | null;
  totalPointsEarned: number;
  totalPointsRedeemed: number;
  currentBalance: number;
  snapshotDate: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReportsRepos {
  dailySalesRollupRepo: MongoDailySalesRollupRepository;
  shiftSummaryRepo: MongoShiftSummaryRollupRepository;
  monthlySalesRollupRepo: MongoMonthlySalesRollupRepository;
  inventoryValuationRepo: MongoInventoryValuationSnapshotRepository;
  employeePerformanceRepo: EmployeePerformanceSnapshotRepository;
  customerLoyaltyRepo: MongoCustomerLoyaltySnapshotRepository;
}

export function getReportsRepos(): ReportsRepos {
  return {
    dailySalesRollupRepo: new MongoDailySalesRollupRepository(),
    shiftSummaryRepo: new MongoShiftSummaryRollupRepository(),
    monthlySalesRollupRepo: new MongoMonthlySalesRollupRepository(),
    inventoryValuationRepo: new MongoInventoryValuationSnapshotRepository(),
    employeePerformanceRepo: new EmployeePerformanceSnapshotRepository(),
    customerLoyaltyRepo: new MongoCustomerLoyaltySnapshotRepository(),
  };
}

export class MongoDailySalesRollupRepository {
  async upsert(rollup: Omit<DailySalesRollup, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('daily_sales_rollup').updateOne(
      { company_id: rollup.companyId, branch_id: rollup.branchId, date: rollup.date },
      {
        $set: {
          gross_revenue_piasters: rollup.grossRevenuePiasters,
          tax_amount_piasters: rollup.taxAmountPiasters,
          discount_amount_piasters: rollup.discountAmountPiasters,
          transaction_count: rollup.transactionCount,
          updated_at: new Date(),
        },
        $setOnInsert: {
          _id: rollup.id,
          company_id: rollup.companyId,
          branch_id: rollup.branchId,
          date: rollup.date,
          created_at: new Date(),
        },
      },
      { upsert: true },
    );
  }

  async findByCompanyBranchDate(
    companyId: string,
    branchId: string,
    date: string,
  ): Promise<DailySalesRollup | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('daily_sales_rollup').findOne({
      company_id: companyId,
      branch_id: branchId,
      date,
    });
    if (!doc) return null;
    return this.toDomain(doc);
  }

  async findByCompanyBranchDateRange(
    companyId: string,
    branchId: string,
    fromDate: string,
    toDate: string,
  ): Promise<DailySalesRollup[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('daily_sales_rollup')
      .find({
        company_id: companyId,
        branch_id: branchId,
        date: { $gte: fromDate, $lte: toDate },
      })
      .sort({ date: 1 })
      .toArray();
    return docs.map((d) => this.toDomain(d));
  }

  private toDomain(doc: any): DailySalesRollup {
    return {
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      branchId: doc.branch_id.toString(),
      date: doc.date,
      grossRevenuePiasters: doc.gross_revenue_piasters ?? 0,
      taxAmountPiasters: doc.tax_amount_piasters ?? 0,
      discountAmountPiasters: doc.discount_amount_piasters ?? 0,
      transactionCount: doc.transaction_count ?? 0,
      createdAt: doc.created_at ?? new Date(),
      updatedAt: doc.updated_at ?? new Date(),
    };
  }
}

export class MongoMonthlySalesRollupRepository {
  async upsert(rollup: Omit<MonthlySalesRollup, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('monthly_sales_rollup').updateOne(
      { company_id: rollup.companyId, branch_id: rollup.branchId, year: rollup.year, month: rollup.month },
      {
        $set: {
          gross_revenue_piasters: rollup.grossRevenuePiasters,
          tax_amount_piasters: rollup.taxAmountPiasters,
          discount_amount_piasters: rollup.discountAmountPiasters,
          transaction_count: rollup.transactionCount,
          updated_at: new Date(),
        },
        $setOnInsert: {
          _id: rollup.id,
          company_id: rollup.companyId,
          branch_id: rollup.branchId,
          year: rollup.year,
          month: rollup.month,
          created_at: new Date(),
        },
      },
      { upsert: true },
    );
  }

  async findByCompanyBranchYearMonth(
    companyId: string,
    branchId: string,
    year: number,
    month: number,
  ): Promise<MonthlySalesRollup | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('monthly_sales_rollup').findOne({
      company_id: companyId,
      branch_id: branchId,
      year,
      month,
    });
    if (!doc) return null;
    return this.toDomain(doc);
  }

  private toDomain(doc: any): MonthlySalesRollup {
    return {
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      branchId: doc.branch_id.toString(),
      year: doc.year,
      month: doc.month,
      grossRevenuePiasters: doc.gross_revenue_piasters ?? 0,
      taxAmountPiasters: doc.tax_amount_piasters ?? 0,
      discountAmountPiasters: doc.discount_amount_piasters ?? 0,
      transactionCount: doc.transaction_count ?? 0,
      createdAt: doc.created_at ?? new Date(),
      updatedAt: doc.updated_at ?? new Date(),
    };
  }
}

export class MongoInventoryValuationSnapshotRepository {
  async upsert(snapshot: Omit<InventoryValuationSnapshot, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('inventory_valuation_snapshot').updateOne(
      {
        company_id: snapshot.companyId,
        warehouse_id: snapshot.warehouseId,
        product_id: snapshot.productId,
        snapshot_date: snapshot.snapshotDate,
      },
      {
        $set: {
          variant_id: snapshot.variantId,
          batch_id: snapshot.batchId,
          quantity_on_hand: snapshot.quantityOnHand,
          cost_price_piasters: snapshot.costPricePiasters,
          total_value_piasters: snapshot.totalValuePiasters,
          updated_at: new Date(),
        },
        $setOnInsert: {
          _id: snapshot.id,
          company_id: snapshot.companyId,
          warehouse_id: snapshot.warehouseId,
          product_id: snapshot.productId,
          snapshot_date: snapshot.snapshotDate,
          created_at: new Date(),
        },
      },
      { upsert: true },
    );
  }

  async findByCompanyWarehouseDate(
    companyId: string,
    warehouseId: string,
    snapshotDate: string,
  ): Promise<InventoryValuationSnapshot[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('inventory_valuation_snapshot')
      .find({
        company_id: companyId,
        warehouse_id: warehouseId,
        snapshot_date: snapshotDate,
      })
      .toArray();
    return docs.map((d) => this.toDomain(d));
  }

  private toDomain(doc: any): InventoryValuationSnapshot {
    return {
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      warehouseId: doc.warehouse_id.toString(),
      productId: doc.product_id.toString(),
      variantId: doc.variant_id ?? null,
      batchId: doc.batch_id ?? null,
      quantityOnHand: doc.quantity_on_hand ?? 0,
      costPricePiasters: doc.cost_price_piasters ?? 0,
      totalValuePiasters: doc.total_value_piasters ?? 0,
      snapshotDate: doc.snapshot_date,
      createdAt: doc.created_at ?? new Date(),
      updatedAt: doc.updated_at ?? new Date(),
    };
  }
}

export class EmployeePerformanceSnapshotRepository {
  async upsert(snapshot: Omit<EmployeePerformanceSnapshot, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('employee_performance_snapshot').updateOne(
      {
        company_id: snapshot.companyId,
        branch_id: snapshot.branchId,
        employee_id: snapshot.employeeId,
        date: snapshot.date,
      },
      {
        $set: {
          shift_session_id: snapshot.shiftSessionId,
          orders_handled: snapshot.ordersHandled,
          total_sales_piasters: snapshot.totalSalesPiasters,
          total_returns_piasters: snapshot.totalReturnsPiasters,
          return_rate: snapshot.returnRate,
          updated_at: new Date(),
        },
        $setOnInsert: {
          _id: snapshot.id,
          company_id: snapshot.companyId,
          branch_id: snapshot.branchId,
          employee_id: snapshot.employeeId,
          date: snapshot.date,
          created_at: new Date(),
        },
      },
      { upsert: true },
    );
  }

  async findByCompanyBranchEmployeeDate(
    companyId: string,
    branchId: string,
    employeeId: string,
    date: string,
  ): Promise<EmployeePerformanceSnapshot | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('employee_performance_snapshot').findOne({
      company_id: companyId,
      branch_id: branchId,
      employee_id: employeeId,
      date,
    });
    if (!doc) return null;
    return this.toDomain(doc);
  }

  private toDomain(doc: any): EmployeePerformanceSnapshot {
    return {
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      branchId: doc.branch_id.toString(),
      employeeId: doc.employee_id.toString(),
      shiftSessionId: doc.shift_session_id ?? null,
      date: doc.date,
      ordersHandled: doc.orders_handled ?? 0,
      totalSalesPiasters: doc.total_sales_piasters ?? 0,
      totalReturnsPiasters: doc.total_returns_piasters ?? 0,
      returnRate: doc.return_rate ?? 0,
      createdAt: doc.created_at ?? new Date(),
      updatedAt: doc.updated_at ?? new Date(),
    };
  }

  async findByCompanyBranchDateRange(
    companyId: string,
    branchId: string,
    fromDate: string,
    toDate: string,
  ): Promise<EmployeePerformanceSnapshot[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('employee_performance_snapshot')
      .find({
        company_id: companyId,
        branch_id: branchId,
        date: { $gte: fromDate, $lte: toDate },
      })
      .toArray();
    return docs.map((d) => this.toDomain(d));
  }
}

export class MongoCustomerLoyaltySnapshotRepository {
  async upsert(snapshot: Omit<CustomerLoyaltySnapshot, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('customer_loyalty_snapshot').updateOne(
      {
        company_id: snapshot.companyId,
        customer_id: snapshot.customerId,
        snapshot_date: snapshot.snapshotDate,
      },
      {
        $set: {
          tier: snapshot.tier,
          total_points_earned: snapshot.totalPointsEarned,
          total_points_redeemed: snapshot.totalPointsRedeemed,
          current_balance: snapshot.currentBalance,
          updated_at: new Date(),
        },
        $setOnInsert: {
          _id: snapshot.id,
          company_id: snapshot.companyId,
          customer_id: snapshot.customerId,
          snapshot_date: snapshot.snapshotDate,
          created_at: new Date(),
        },
      },
      { upsert: true },
    );
  }

  async findByCompanyCustomerSnapshotDate(
    companyId: string,
    customerId: string,
    snapshotDate: string,
  ): Promise<CustomerLoyaltySnapshot | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('customer_loyalty_snapshot').findOne({
      company_id: companyId,
      customer_id: customerId,
      snapshot_date: snapshotDate,
    });
    if (!doc) return null;
    return this.toDomain(doc);
  }

  async findByCompanyDateRange(
    companyId: string,
    fromDate: string,
    toDate: string,
  ): Promise<CustomerLoyaltySnapshot[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('customer_loyalty_snapshot')
      .find({
        company_id: companyId,
        snapshot_date: { $gte: fromDate, $lte: toDate },
      })
      .toArray();
    return docs.map((d) => this.toDomain(d));
  }

  private toDomain(doc: any): CustomerLoyaltySnapshot {
    return {
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      customerId: doc.customer_id.toString(),
      tier: doc.tier ?? null,
      totalPointsEarned: doc.total_points_earned ?? 0,
      totalPointsRedeemed: doc.total_points_redeemed ?? 0,
      currentBalance: doc.current_balance ?? 0,
      snapshotDate: doc.snapshot_date,
      createdAt: doc.created_at ?? new Date(),
      updatedAt: doc.updated_at ?? new Date(),
    };
  }
}

export class MongoReportPaymentTransactionRepository {
  async findByCompanyDateRange(companyId: string, from: string, to: string): Promise<any[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('payments')
      .find({
        company_id: companyId,
        created_at: { $gte: new Date(from), $lte: new Date(to) },
      })
      .toArray();
    return docs.map((d) => ({
      id: d._id.toString(),
      orderId: d.order_id.toString(),
      companyId: d.company_id.toString(),
      tenderType: d.tender_type,
      amountPiasters: d.amount_piasters,
      createdAt: d.created_at?.toISOString() || new Date().toISOString(),
    }));
  }
}

export class MongoReportStockMovementRepository {
  async findByCompanyWarehouseDateRange(
    companyId: string,
    warehouseId: string,
    from: string,
    to: string,
  ): Promise<any[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('stock_movement_events')
      .find({
        company_id: companyId,
        warehouse_id: warehouseId,
        created_at: { $gte: new Date(from), $lte: new Date(to) },
      })
      .toArray();
    return docs.map((d) => ({
      id: d._id.toString(),
      companyId: d.company_id.toString(),
      warehouseId: d.warehouse_id.toString(),
      productId: d.product_id.toString(),
      variantId: d.variant_id,
      batchId: d.batch_id,
      eventType: d.event_type,
      quantity: d.quantity,
      createdAt: d.created_at?.toISOString() || new Date().toISOString(),
    }));
  }
}

export class MongoReportOrderRepository {
  async findByCompanyBranchDateRange(companyId: string, branchId: string, from: string, to: string): Promise<any[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('orders')
      .find({
        company_id: companyId,
        branch_id: branchId,
        status: 'completed',
        created_at: { $gte: new Date(from), $lte: new Date(to) },
      })
      .toArray();

    // The tender rows are what the payment split is built from. Without them the
    // split can only guess, and a card sale gets reported as cash.
    const orderIds = docs.map((d) => d._id);
    const paymentDocs = orderIds.length
      ? await db.collection<any>('payments').find({ order_id: { $in: orderIds } }).toArray()
      : [];
    const paymentsByOrder = new Map<string, { tenderType: string; amountPiasters: number }[]>();
    for (const payment of paymentDocs) {
      const orderId = payment.order_id.toString();
      const rows = paymentsByOrder.get(orderId) ?? [];
      rows.push({ tenderType: payment.tender_type, amountPiasters: payment.amount_piasters });
      paymentsByOrder.set(orderId, rows);
    }

    return docs.map((d) => ({
      id: d._id.toString(),
      companyId: d.company_id.toString(),
      branchId: d.branch_id.toString(),
      cashierId: d.cashier_id.toString(),
      customerId: d.customer_id?.toString() ?? null,
      grandTotalPiasters: d.grand_total,
      subtotalPiasters: d.subtotal,
      taxTotalPiasters: d.tax_total,
      discountTotalPiasters: d.discount_total,
      payments: paymentsByOrder.get(d._id.toString()) ?? [],
      createdAt: d.created_at?.toISOString() || new Date().toISOString(),
    }));
  }
}

/** The shift columns the reports layer needs from shift_sessions. */
export interface ShiftSessionRow {
  id: string;
  companyId: string;
  branchId: string;
  cashierId: string;
  status: string;
  openingCashPiasters: number;
  closingCashPiasters: number | null;
  openedAt: string;
  closedAt: string | null;
}

export class MongoReportShiftRepository {
  private mapShift(d: any): ShiftSessionRow {
    return {
      id: d._id.toString(),
      companyId: d.company_id.toString(),
      branchId: d.branch_id.toString(),
      cashierId: d.cashier_id.toString(),
      status: d.status,
      openingCashPiasters: d.opening_cash_piasters ?? 0,
      closingCashPiasters: d.closing_cash_piasters ?? null,
      openedAt: d.opened_at?.toISOString() || new Date().toISOString(),
      closedAt: d.closed_at?.toISOString() || null,
    };
  }

  async findById(companyId: string, shiftSessionId: string): Promise<ShiftSessionRow | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<any>('shift_sessions')
      .findOne({ _id: shiftSessionId, company_id: companyId });
    return doc ? this.mapShift(doc) : null;
  }

  /**
   * The cashier's open shift, optionally narrowed to one branch. A caller that
   * has no branch in hand still gets their own open session rather than nothing.
   */
  async findOpenForCashier(
    companyId: string,
    cashierId: string,
    branchId?: string | null,
  ): Promise<ShiftSessionRow | null> {
    const db = await getMongoDb();
    const query: Record<string, unknown> = {
      company_id: companyId,
      cashier_id: cashierId,
      status: 'open',
    };
    if (branchId) query.branch_id = branchId;
    const doc = await db.collection<any>('shift_sessions').findOne(query);
    return doc ? this.mapShift(doc) : null;
  }

  /** Shifts that opened on one day, in open order: how "shift 3" is numbered. */
  async findOpenedOn(
    companyId: string,
    branchId: string,
    date: string,
  ): Promise<ShiftSessionRow[]> {
    return this.findByCompanyBranchDateRange(
      companyId,
      branchId,
      `${date}T00:00:00.000Z`,
      `${date}T23:59:59.999Z`,
    );
  }

  async findByCompanyBranchDateRange(
    companyId: string,
    branchId: string,
    from: string,
    to: string,
  ): Promise<ShiftSessionRow[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('shift_sessions')
      .find({
        company_id: companyId,
        branch_id: branchId,
        opened_at: { $gte: new Date(from), $lte: new Date(to) },
      })
      .sort({ opened_at: 1 })
      .toArray();
    return docs.map((d) => this.mapShift(d));
  }
}

/**
 * The shift summary read model.
 *
 * A full-row write rather than $inc: a shift's figures are one document built by
 * the pure functions in `rollups/shift-rollup`, and folding them in memory keeps
 * that the only implementation. The projection worker is the only writer, and it
 * already skips events it has seen.
 */
export class MongoShiftSummaryRollupRepository {
  async findByShift(shift: {
    companyId: string;
    branchId: string;
    shiftSessionId: string;
    cashierId: string;
  }): Promise<ShiftSummaryRollup | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('shift_summary_rollup').findOne({
      company_id: shift.companyId,
      branch_id: shift.branchId,
      shift_session_id: shift.shiftSessionId,
      cashier_id: shift.cashierId,
    });
    return doc ? this.toDomain(doc) : null;
  }

  async save(rollup: ShiftSummaryRollup): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('shift_summary_rollup').updateOne(
      {
        company_id: rollup.companyId,
        branch_id: rollup.branchId,
        shift_session_id: rollup.shiftSessionId,
        cashier_id: rollup.cashierId,
      },
      {
        $set: {
          status: rollup.status,
          opened_at: new Date(rollup.openedAt),
          closed_at: rollup.closedAt ? new Date(rollup.closedAt) : null,
          opening_cash_piasters: rollup.openingCashPiasters,
          closing_cash_piasters: rollup.closingCashPiasters,
          order_count: rollup.totals.orders,
          gross_revenue_piasters: rollup.totals.revenuePiasters,
          tax_amount_piasters: rollup.totals.taxPiasters,
          discount_amount_piasters: rollup.totals.discountPiasters,
          tender_lines: rollup.totals.tenderLines.map((line) => ({
            tender_type: line.tenderType,
            count: line.count,
            amount_piasters: line.amountPiasters,
          })),
          returns_count: rollup.returnsCount,
          returns_total_piasters: rollup.returnsTotalPiasters,
          updated_at: rollup.updatedAt,
        },
        $setOnInsert: {
          _id: rollup.id,
          company_id: rollup.companyId,
          branch_id: rollup.branchId,
          shift_session_id: rollup.shiftSessionId,
          cashier_id: rollup.cashierId,
          created_at: rollup.createdAt,
        },
      },
      { upsert: true },
    );
  }

  private toDomain(doc: any): ShiftSummaryRollup {
    return {
      id: doc._id.toString(),
      companyId: doc.company_id.toString(),
      branchId: doc.branch_id.toString(),
      shiftSessionId: doc.shift_session_id.toString(),
      cashierId: doc.cashier_id.toString(),
      status: doc.status === 'closed' ? 'closed' : 'open',
      openedAt: doc.opened_at?.toISOString() || new Date().toISOString(),
      closedAt: doc.closed_at?.toISOString() ?? null,
      openingCashPiasters: doc.opening_cash_piasters ?? 0,
      closingCashPiasters: doc.closing_cash_piasters ?? null,
      totals: {
        orders: doc.order_count ?? 0,
        revenuePiasters: doc.gross_revenue_piasters ?? 0,
        taxPiasters: doc.tax_amount_piasters ?? 0,
        discountPiasters: doc.discount_amount_piasters ?? 0,
        tenderLines: (doc.tender_lines ?? []).map((line: any) => ({
          tenderType: line.tender_type,
          count: line.count ?? 0,
          amountPiasters: line.amount_piasters ?? 0,
        })),
      },
      returnsCount: doc.returns_count ?? 0,
      returnsTotalPiasters: doc.returns_total_piasters ?? 0,
      createdAt: doc.created_at ?? new Date(),
      updatedAt: doc.updated_at ?? new Date(),
    };
  }
}

export { EmployeePerformanceSnapshotRepository as MongoEmployeePerformanceSnapshotRepository };

// ─── Tax report lines (Phase 11 extension) ───────────────────────────────────

/**
 * One sold line, as the tax report needs it.
 *
 * The report is built from lines rather than from tenders: tax is a property of
 * what was sold, not of how it was paid, and the treatment was recorded on the
 * line when the sale happened.
 */
export interface TaxReportLine {
  orderId: string;
  lineId: string;
  treatment: 'standard' | 'exempt' | 'zero_rated';
  exemptionCode: string | null;
  /** Line value before tax, after the line's own discount. */
  netPiasters: number;
  taxPiasters: number;
  soldAt: string;
}

export class MongoReportTaxLineRepository {
  async findLines(companyId: string, from: string, to: string): Promise<TaxReportLine[]> {
    const db = await getMongoDb();
    const orders = await db
      .collection<any>('orders')
      .find({
        company_id: companyId,
        status: { $in: ['completed', 'partially_returned', 'fully_returned'] },
        created_at: { $gte: new Date(from), $lte: new Date(to) },
      })
      .project({ _id: 1, created_at: 1 })
      .toArray();
    if (orders.length === 0) return [];

    const soldAtByOrder = new Map<string, string>();
    for (const order of orders) {
      soldAtByOrder.set(order._id.toString(), order.created_at?.toISOString() ?? '');
    }

    const lines = await db
      .collection<any>('order_lines')
      .find({ order_id: { $in: [...soldAtByOrder.keys()] } })
      .toArray();

    return lines.map((line) => {
      // The same rule the sale used: quantity × price rounded half up to the
      // piaster. A report that multiplied raw would show a revenue the receipt
      // never charged.
      const net =
        piastersForQuantity(line.quantity ?? 0, line.unit_price_piasters ?? 0) -
        (line.discount_amount_piasters ?? 0);
      return {
        orderId: line.order_id.toString(),
        lineId: line._id.toString(),
        // Orders written before exemptions existed carry no treatment and were
        // taxed at the standard rate.
        treatment: (line.tax_treatment ?? 'standard') as TaxReportLine['treatment'],
        exemptionCode: line.tax_exemption_code ?? null,
        netPiasters: net,
        taxPiasters: line.tax_amount_piasters ?? 0,
        soldAt: soldAtByOrder.get(line.order_id.toString()) ?? '',
      };
    });
  }
}
