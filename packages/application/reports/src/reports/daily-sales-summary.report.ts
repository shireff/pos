import {
  MongoDailySalesRollupRepository,
  MongoReportOrderRepository,
} from '../ports';
import {
  addTotals,
  aggregateOrders,
  emptySalesTotals,
  tenderSplit,
  totalsFromDailyRollup,
} from '../rollups/sales-totals';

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

    // The order rows folded by the same functions the shift report and the
    // projection use, so a figure quoted here and the same figure quoted for a
    // shift are one implementation rather than two that agree by luck.
    const orderTotals = aggregateOrders(orders);

    const topProducts = orders
      .map((order: { id: string; grandTotalPiasters: number }) => ({
        productId: '',
        name: `Order ${order.id.slice(0, 8)}`,
        quantity: 1,
        revenue: order.grandTotalPiasters,
      }))
      .sort((a: { revenue: number }, b: { revenue: number }) => b.revenue - a.revenue)
      .slice(0, 5);

    const rollupTotals = rollups.reduce(
      (totals, rollup) => addTotals(totals, totalsFromDailyRollup(rollup)),
      emptySalesTotals(),
    );
    const figures = rollups.length > 0 ? rollupTotals : orderTotals;

    return {
      date: to,
      from,
      to,
      branchId: input.branchId,
      totalOrders: figures.orders,
      totalRevenue: figures.revenuePiasters,
      totalTax: figures.taxPiasters,
      totalDiscount: figures.discountPiasters,
      topProducts,
      paymentMethodSplit: tenderSplit(orderTotals),
    };
  }
}
