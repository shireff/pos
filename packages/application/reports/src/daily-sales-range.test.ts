import { describe, it, expect } from 'vitest';
import { DailySalesSummaryReport } from './reports/daily-sales-summary.report';
import type { DailySalesRollup } from './ports';

interface DayFigures {
  date: string;
  revenue: number;
  tax: number;
  discount: number;
  orders: number;
}

const WEEK: DayFigures[] = [
  { date: '2026-12-07', revenue: 100000, tax: 10000, discount: 2000, orders: 12 },
  { date: '2026-12-08', revenue: 150000, tax: 15000, discount: 3000, orders: 18 },
  { date: '2026-12-09', revenue: 90000, tax: 9000, discount: 1000, orders: 9 },
  { date: '2026-12-10', revenue: 0, tax: 0, discount: 0, orders: 0 },
  { date: '2026-12-11', revenue: 210000, tax: 21000, discount: 5000, orders: 25 },
  { date: '2026-12-12', revenue: 420000, tax: 42000, discount: 12000, orders: 37 },
];

function rollupFor(day: DayFigures): DailySalesRollup {
  return {
    id: `rollup-${day.date}`,
    companyId: 'company-1',
    branchId: 'branch-1',
    date: day.date,
    grossRevenuePiasters: day.revenue,
    taxAmountPiasters: day.tax,
    discountAmountPiasters: day.discount,
    transactionCount: day.orders,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

/** In-memory stand-in for the rollup repository, single day and range. */
const dailyRepo = {
  async findByCompanyBranchDate(_companyId: string, _branchId: string, date: string): Promise<DailySalesRollup | null> {
    const day = WEEK.find((entry) => entry.date === date);
    return day ? rollupFor(day) : null;
  },
  async findByCompanyBranchDateRange(
    _companyId: string,
    _branchId: string,
    from: string,
    to: string,
  ): Promise<DailySalesRollup[]> {
    return WEEK.filter((entry) => entry.date >= from && entry.date <= to).map(rollupFor);
  },
};

/** Orders for the same days, so the order-based fallback agrees with the rollups. */
const orderRepo = {
  async findByCompanyBranchDateRange(_companyId: string, _branchId: string, from: string, to: string) {
    const orders: Array<Record<string, number | string>> = [];
    for (const day of WEEK.filter((entry) => entry.date >= from && entry.date <= to)) {
      for (let index = 0; index < day.orders; index += 1) {
        orders.push({
          id: `${day.date}-${index}`,
          grandTotalPiasters: Math.round(day.revenue / Math.max(1, day.orders)),
          taxTotalPiasters: Math.round(day.tax / Math.max(1, day.orders)),
          discountTotalPiasters: Math.round(day.discount / Math.max(1, day.orders)),
        });
      }
    }
    return orders;
  },
};

const report = new DailySalesSummaryReport(dailyRepo as never, orderRepo as never);

describe('DailySalesSummaryReport range', () => {
  it('keeps a single-day report a single day', async () => {
    const result = await report.execute({ companyId: 'company-1', branchId: 'branch-1', date: '2026-12-12' });

    expect(result.from).toBe('2026-12-12');
    expect(result.to).toBe('2026-12-12');
    expect(result.date).toBe('2026-12-12');
    expect(result.totalRevenue).toBe(420000);
  });

  it('aggregates a range in the report, not in the caller', async () => {
    const result = await report.execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-07',
      to: '2026-12-12',
    });

    expect(result.from).toBe('2026-12-07');
    expect(result.to).toBe('2026-12-12');
    expect(result.totalOrders).toBe(101);
    expect(result.totalRevenue).toBe(970000);
    expect(result.totalTax).toBe(97000);
    expect(result.totalDiscount).toBe(23000);
  });

  it('agrees with the sum of the single-day reports for the same range', async () => {
    const range = await report.execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-07',
      to: '2026-12-12',
    });

    let revenue = 0;
    let tax = 0;
    let discount = 0;
    let orders = 0;
    for (const day of WEEK) {
      const single = await report.execute({ companyId: 'company-1', branchId: 'branch-1', date: day.date });
      revenue += single.totalRevenue;
      tax += single.totalTax;
      discount += single.totalDiscount;
      orders += single.totalOrders;
    }

    expect(range.totalRevenue).toBe(revenue);
    expect(range.totalTax).toBe(tax);
    expect(range.totalDiscount).toBe(discount);
    expect(range.totalOrders).toBe(orders);
  });

  it('agrees when the rollups are missing and the order rows carry the figures', async () => {
    const withoutRollups = new DailySalesSummaryReport(
      { findByCompanyBranchDate: async () => null, findByCompanyBranchDateRange: async () => [] } as never,
      orderRepo as never,
    );

    const range = await withoutRollups.execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-07',
      to: '2026-12-12',
    });

    let orders = 0;
    for (const day of WEEK) {
      const single = await withoutRollups.execute({ companyId: 'company-1', branchId: 'branch-1', date: day.date });
      orders += single.totalOrders;
    }

    expect(range.totalOrders).toBe(orders);
    expect(range.totalOrders).toBe(101);
  });

  it('rejects a range that ends before it starts', async () => {
    await expect(
      report.execute({ companyId: 'company-1', branchId: 'branch-1', date: '2026-12-12', to: '2026-12-07' }),
    ).rejects.toThrow(/before its start/);
  });
});
