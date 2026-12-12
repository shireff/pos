import { describe, it, expect } from 'vitest';
import { DailySalesSummaryReport } from './reports/daily-sales-summary.report';
import { ShiftSummaryReport, ShiftNotRecordedError } from './reports/shift-summary.report';
import {
  addTotals,
  applyOrder,
  applyRefund,
  totalsFromDailyRollup,
  totalsToDailyRollup,
} from './rollups/sales-totals';
import type { ReportOrderRow } from './rollups/sales-totals';
import {
  applyOrderToShift,
  closeShiftRollup,
  emptyShiftRollup,
  recordReturnOnShift,
  rollupFromOrders,
  type ShiftKey,
} from './rollups/shift-rollup';
import type { DailySalesRollup, ShiftSummaryRollup } from './ports';
import { KpiRegistry, computeShiftKpis, getKpiDefinition } from './kpi-registry';

/**
 * The shift report's promise is that its figures are the daily report's figures
 * over fewer orders. These tests hold it to that: the same order rows are folded
 * into a daily rollup and into shift rollups by the same functions the projection
 * worker calls, then both reports are asked for their numbers.
 */

const COMPANY = 'company-1';
const BRANCH = 'branch-1';
const DATE = '2026-12-12';

const SHIFT_A: ShiftKey = {
  companyId: COMPANY,
  branchId: BRANCH,
  shiftSessionId: 'shift-a',
  cashierId: 'cashier-1',
  openedAt: '2026-12-12T08:00:00.000Z',
  openingCashPiasters: 50_000,
};

const SHIFT_B: ShiftKey = {
  companyId: COMPANY,
  branchId: BRANCH,
  shiftSessionId: 'shift-b',
  cashierId: 'cashier-2',
  openedAt: '2026-12-12T16:00:00.000Z',
  openingCashPiasters: 40_000,
};

function order(
  id: string,
  grandTotalPiasters: number,
  taxTotalPiasters: number,
  discountTotalPiasters: number,
  payments: { tenderType: string; amountPiasters: number }[],
): ReportOrderRow {
  return { id, grandTotalPiasters, taxTotalPiasters, discountTotalPiasters, payments };
}

/** Three orders on the morning shift: two card, one split cash and wallet. */
const MORNING: ReportOrderRow[] = [
  order('a1', 12_000, 1_200, 500, [{ tenderType: 'card', amountPiasters: 12_000 }]),
  order('a2', 30_000, 3_000, 1_500, [{ tenderType: 'card', amountPiasters: 30_000 }]),
  order('a3', 8_000, 800, 0, [
    { tenderType: 'cash', amountPiasters: 5_000 },
    { tenderType: 'vodafone_cash', amountPiasters: 3_000 },
  ]),
];

/** Two orders on the evening shift, both cash. */
const EVENING: ReportOrderRow[] = [
  order('b1', 25_000, 2_500, 1_000, [{ tenderType: 'cash', amountPiasters: 25_000 }]),
  order('b2', 7_000, 700, 0, [{ tenderType: 'cash', amountPiasters: 7_000 }]),
];

const DAY = [...MORNING, ...EVENING];

/** Folds orders into a day's rollup exactly as ProjectionWorker.handleOrderCompleted does. */
function projectDay(orders: readonly ReportOrderRow[]): DailySalesRollup {
  const totals = orders.reduce(applyOrder, totalsFromDailyRollup(null));
  return {
    id: 'daily-rollup-1',
    companyId: COMPANY,
    branchId: BRANCH,
    date: DATE,
    ...totalsToDailyRollup(totals),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

/** Folds orders into a shift's row exactly as ProjectionWorker does, tender by tender. */
function projectShift(key: ShiftKey, orders: readonly ReportOrderRow[]): ShiftSummaryRollup {
  let rollup = emptyShiftRollup(key, `rollup-${key.shiftSessionId}`);
  for (const row of orders) rollup = applyOrderToShift(rollup, row);
  return rollup;
}

function dailyReportFor(
  orders: readonly ReportOrderRow[],
  rollups: DailySalesRollup[] = [projectDay(orders)],
): DailySalesSummaryReport {
  const dailyRepo = {
    async findByCompanyBranchDate() {
      return rollups[0] ?? null;
    },
    async findByCompanyBranchDateRange() {
      return rollups;
    },
  };
  const orderRepo = {
    async findByCompanyBranchDateRange() {
      return orders;
    },
  };
  return new DailySalesSummaryReport(dailyRepo as never, orderRepo as never);
}

function shiftReportFor(rows: ShiftSummaryRollup[]): ShiftSummaryReport {
  const repo = {
    async findByShift(shift: {
      companyId: string;
      branchId: string;
      shiftSessionId: string;
      cashierId: string;
    }) {
      return (
        rows.find(
          (row) =>
            row.companyId === shift.companyId &&
            row.branchId === shift.branchId &&
            row.shiftSessionId === shift.shiftSessionId &&
            row.cashierId === shift.cashierId,
        ) ?? null
      );
    },
  };
  return new ShiftSummaryReport(repo as never);
}

function shiftInput(key: ShiftKey) {
  return {
    companyId: key.companyId,
    branchId: key.branchId,
    shiftSessionId: key.shiftSessionId,
    cashierId: key.cashierId,
  };
}

describe('ShiftSummaryReport matches the daily sales report', () => {
  it("reports the same figures as the daily report for the shift's own orders", async () => {
    const morning = projectShift(SHIFT_A, MORNING);
    const shift = await shiftReportFor([morning]).execute(shiftInput(SHIFT_A));
    const daily = await dailyReportFor(MORNING).execute({
      companyId: COMPANY,
      branchId: BRANCH,
      date: DATE,
    });

    expect(shift.totalOrders).toBe(daily.totalOrders);
    expect(shift.totalRevenue).toBe(daily.totalRevenue);
    expect(shift.totalTax).toBe(daily.totalTax);
    expect(shift.totalDiscount).toBe(daily.totalDiscount);
    expect(shift.paymentMethodSplit).toEqual(daily.paymentMethodSplit);
  });

  it('adds up to the daily report when both shifts are counted', async () => {
    const rows = [projectShift(SHIFT_A, MORNING), projectShift(SHIFT_B, EVENING)];
    const report = shiftReportFor(rows);
    const morning = await report.execute(shiftInput(SHIFT_A));
    const evening = await report.execute(shiftInput(SHIFT_B));
    const daily = await dailyReportFor(DAY).execute({
      companyId: COMPANY,
      branchId: BRANCH,
      date: DATE,
    });

    expect(morning.totalOrders + evening.totalOrders).toBe(daily.totalOrders);
    expect(morning.totalRevenue + evening.totalRevenue).toBe(daily.totalRevenue);
    expect(morning.totalTax + evening.totalTax).toBe(daily.totalTax);
    expect(morning.totalDiscount + evening.totalDiscount).toBe(daily.totalDiscount);
  });

  it('agrees with the daily report when the shift row was folded at close instead', async () => {
    // No tender-by-tender projection: the shift closed and the backfill built
    // the row from the orders that carry its id.
    const evening = rollupFromOrders(SHIFT_B, 'rollup-shift-b', EVENING);
    const shift = await shiftReportFor([evening]).execute(shiftInput(SHIFT_B));
    const daily = await dailyReportFor(EVENING).execute({
      companyId: COMPANY,
      branchId: BRANCH,
      date: DATE,
    });

    expect(shift.totalOrders).toBe(daily.totalOrders);
    expect(shift.totalRevenue).toBe(daily.totalRevenue);
    expect(shift.paymentMethodSplit).toEqual(daily.paymentMethodSplit);
  });

  it('agrees with the daily report when the daily rollup is missing and orders carry the figures', async () => {
    const morning = projectShift(SHIFT_A, MORNING);
    const shift = await shiftReportFor([morning]).execute(shiftInput(SHIFT_A));
    const daily = await dailyReportFor(MORNING, []).execute({
      companyId: COMPANY,
      branchId: BRANCH,
      date: DATE,
    });

    expect(shift.totalOrders).toBe(daily.totalOrders);
    expect(shift.totalRevenue).toBe(daily.totalRevenue);
  });

  it('takes a cash refund out of revenue and out of the cash the drawer should hold', async () => {
    const withRefund = recordReturnOnShift(projectShift(SHIFT_B, EVENING), {
      amountPiasters: 7_000,
      tenderType: 'cash',
    });
    const shift = await shiftReportFor([withRefund]).execute(shiftInput(SHIFT_B));

    // The daily path the worker takes for the same refund: the day's rollup
    // loses the refund from revenue. The shift also loses it from its cash line,
    // because that is the drawer the cash left.
    const refundedDay: DailySalesRollup = {
      ...projectDay(EVENING),
      ...totalsToDailyRollup(
        applyRefund(totalsFromDailyRollup(projectDay(EVENING)), { amountPiasters: 7_000 }),
      ),
    };
    const daily = await dailyReportFor(EVENING, [refundedDay]).execute({
      companyId: COMPANY,
      branchId: BRANCH,
      date: DATE,
    });

    expect(shift.totalRevenue).toBe(daily.totalRevenue);
    expect(shift.returnsCount).toBe(1);
    expect(shift.returnsTotalPiasters).toBe(7_000);
    // 40,000 float + 32,000 cash taken - 7,000 paid back out.
    expect(shift.expectedCashPiasters).toBe(65_000);
  });
});

describe('ShiftSummaryReport cash reconciliation', () => {
  it('works out expected cash and variance from the float, the cash taken and the count', async () => {
    const closed = closeShiftRollup(projectShift(SHIFT_A, MORNING), {
      closingCashPiasters: 53_000,
      closedAt: '2026-12-12T15:00:00.000Z',
    });
    const shift = await shiftReportFor([closed]).execute(shiftInput(SHIFT_A));

    expect(shift.openingFloatPiasters).toBe(50_000);
    expect(shift.countedCashPiasters).toBe(53_000);
    expect(shift.expectedCashPiasters).toBe(55_000);
    expect(shift.variancePiasters).toBe(-2_000);
    expect(shift.status).toBe('closed');
  });

  it('reports no variance for a shift whose drawer has not been counted', async () => {
    const shift = await shiftReportFor([projectShift(SHIFT_A, MORNING)]).execute(shiftInput(SHIFT_A));

    expect(shift.countedCashPiasters).toBeNull();
    expect(shift.variancePiasters).toBeNull();
    expect(shift.expectedCashPiasters).toBe(55_000);
    expect(shift.status).toBe('open');
  });

  it('refuses a shift it has no takings for instead of reporting zeros', async () => {
    await expect(shiftReportFor([]).execute(shiftInput(SHIFT_A))).rejects.toBeInstanceOf(
      ShiftNotRecordedError,
    );
  });
});

describe('shift KPIs', () => {
  it('publishes the shift figures in the KPI registry', () => {
    expect(getKpiDefinition('shiftCashVariance')?.label).toBe('Cash Variance');
    expect(getKpiDefinition('shiftOpeningFloat')?.format).toBe('currency');
  });

  it('computes the shift report figures from the registry definitions', () => {
    const kpis = computeShiftKpis({
      orderCount: 4,
      revenuePiasters: 40_000,
      returnsTotalPiasters: 0,
      openingFloatPiasters: 50_000,
      countedCashPiasters: 53_000,
      expectedCashPiasters: 55_000,
      variancePiasters: -2_000,
    });

    expect(kpis.find((kpi) => kpi.name === 'shiftCashVariance')?.value).toBe(-2_000);
    expect(kpis.find((kpi) => kpi.name === 'shiftAverageBasket')?.value).toBe(10_000);
  });

  it('keeps shift KPIs out of the daily dashboard set', async () => {
    const registry = new KpiRegistry({
      dailySalesRollupRepo: { findByCompanyBranchDate: async () => null },
      monthlySalesRollupRepo: { findByCompanyBranchYearMonth: async () => null },
      customerLoyaltyRepo: { findByCompanyCustomerSnapshotDate: async () => null },
    } as never);

    const kpis = await registry.computeAll(COMPANY, BRANCH, DATE);
    expect(kpis.some((kpi) => kpi.name.startsWith('shift'))).toBe(false);
  });
});

describe('shift totals fold', () => {
  it('adds two tender lines of the same type instead of listing the type twice', () => {
    const totals = MORNING.reduce(applyOrder, totalsFromDailyRollup(null));
    const combined = addTotals(totals, totals);

    expect(combined.tenderLines.filter((line) => line.tenderType === 'card')).toHaveLength(1);
    expect(combined.revenuePiasters).toBe(100_000);
  });

  it('counts an order whose tender rows have not landed as cash, like the daily report', () => {
    const totals = applyOrder(totalsFromDailyRollup(null), order('c1', 9_000, 900, 0, []));
    expect(totals.tenderLines).toEqual([{ tenderType: 'cash', count: 1, amountPiasters: 9_000 }]);
  });
});
