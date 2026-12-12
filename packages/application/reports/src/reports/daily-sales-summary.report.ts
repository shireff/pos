import {
  MongoDailySalesRollupRepository,
  MongoReportOrderRepository,
} from '../ports';

export interface DailySalesSummaryInput {
  companyId: string;
  branchId: string;
  /** First day covered, YYYY-MM-DD. A single-day report passes the same value for `to`. */
  date: string;
  /**
   * Inclusive last day. When it is set and differs from `date`, the report
   * covers a range and aggregates it here, once, by the same rules as a single
   * day. Callers never sum daily figures themselves.
   */
  to?: string;
}

export interface DailySalesSummaryOutput {
  /** Last day covered; kept as `date` so existing callers keep working. */
  date: string;
  /** First day covered. Equal to `date` for a single-day report. */
  from: string;
  to: string;
  branchId: string;
  totalOrders: number;
  totalRevenue: number;
  totalTax: number;
  totalDiscount: number;
  topProducts: { productId: string; name: string; quantity: number; revenue: number }[];
  paymentMethodSplit: Record<string, number>;
}

export class DailySalesSummaryReport {
  constructor(
    private readonly dailyRepo: MongoDailySalesRollupRepository,
    private readonly orderRepo: MongoReportOrderRepository,
  ) {}

  async execute(input: DailySalesSummaryInput): Promise<DailySalesSummaryOutput> {
    const from = input.date;
    const to = input.to ?? input.date;
    if (to < from) {
      throw new Error(`Daily sales summary: the end of the range (${to}) is before its start (${from}).`);
    }

    const rollups =
      from === to
        ? [await this.dailyRepo.findByCompanyBranchDate(input.companyId, input.branchId, from)].filter(
            (rollup): rollup is NonNullable<typeof rollup> => rollup !== null,
          )
        : await this.dailyRepo.findByCompanyBranchDateRange(input.companyId, input.branchId, from, to);

    const orders = await this.orderRepo.findByCompanyBranchDateRange(
      input.companyId,
      input.branchId,
      from,
      `${to}T23:59:59.999Z`,
    );

    const productMap = new Map<string, { name: string; quantity: number; revenue: number }>();
    const paymentMap = new Map<string, number>();

    for (const order of orders) {
      paymentMap.set('cash', (paymentMap.get('cash') ?? 0) + order.grandTotalPiasters);
      productMap.set(`order-${order.id}`, { name: `Order ${order.id.slice(0, 8)}`, quantity: 1, revenue: order.grandTotalPiasters });
    }

    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)
      .map((p) => ({ productId: '', name: p.name, quantity: p.quantity, revenue: p.revenue }));

    const rollupTotals = rollups.reduce(
      (totals, rollup) => ({
        totalOrders: totals.totalOrders + rollup.transactionCount,
        totalRevenue: totals.totalRevenue + rollup.grossRevenuePiasters,
        totalTax: totals.totalTax + rollup.taxAmountPiasters,
        totalDiscount: totals.totalDiscount + rollup.discountAmountPiasters,
      }),
      { totalOrders: 0, totalRevenue: 0, totalTax: 0, totalDiscount: 0 },
    );

    return {
      date: to,
      from,
      to,
      branchId: input.branchId,
      totalOrders: rollups.length > 0 ? rollupTotals.totalOrders : orders.length,
      totalRevenue:
        rollups.length > 0
          ? rollupTotals.totalRevenue
          : orders.reduce((sum, order) => sum + order.grandTotalPiasters, 0),
      totalTax:
        rollups.length > 0 ? rollupTotals.totalTax : orders.reduce((sum, order) => sum + order.taxTotalPiasters, 0),
      totalDiscount:
        rollups.length > 0
          ? rollupTotals.totalDiscount
          : orders.reduce((sum, order) => sum + order.discountTotalPiasters, 0),
      topProducts,
      paymentMethodSplit: Object.fromEntries(paymentMap),
    };
  }
}
