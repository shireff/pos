import {
  BranchComparisonReport,
  DailySalesSummaryReport,
  ProfitAndLossReport,
  type DailySalesRollup,
  type MongoDailySalesRollupRepository,
  type MongoMonthlySalesRollupRepository,
  type MongoReportOrderRepository,
  type MonthlySalesRollup,
} from '@packages/application-reports';
import {
  captureEnvironment,
  compareToReferenceProfile,
  INDICATIVE_ONLY_NOTICE,
  NFR1_REFERENCE_MACHINE,
  type BenchmarkEnvironment,
  type ReferenceProfileComparison,
} from './benchmark-environment';
import { createRandom } from './benchmark-dataset';
import {
  countAboveThreshold,
  formatSummary,
  summarize,
  type LatencySummary,
} from './benchmark-stats';

/**
 * Report query path harness — Phase 19 (plan/phase-19-performance-optimization/TESTS.md).
 *
 * Targets it measures against, quoted from TESTS.md:
 *   - Daily sales report, 1 branch, 1 month of data: < 500ms
 *   - Profit & loss, 12 months, 3 branches:         < 2000ms
 *   - Branch comparison, 5 branches:                < 1000ms
 *
 * The three report use-cases are the production classes. Their repositories are
 * in-memory stand-ins that keep the same access shape as the Mongo adapters
 * (a point lookup for a single rollup, a range scan for a date window), so the
 * harness times the report logic and row handling. It does NOT time MongoDB:
 * index seeks, document deserialisation and network hops are absent. That means
 * these numbers are a floor, and the CHECKLIST item "all report queries run
 * under 200ms on the 12-month sample dataset" stays open until it is measured
 * against a real database on the reference machine.
 */

export const REPORT_HARNESS_SCOPE =
  'report use-case classes over in-memory read models (point lookup + date range scan); ' +
  'no MongoDB, no HTTP';

export interface ReportTarget {
  key: 'dailySales' | 'pnl' | 'branchComparison';
  label: string;
  targetMs: number;
  callsPerIteration: number;
}

export const REPORT_TARGETS: readonly ReportTarget[] = [
  {
    key: 'dailySales',
    label: 'Daily sales summary — 1 branch, 1 month of data',
    targetMs: 500,
    callsPerIteration: 1,
  },
  {
    key: 'pnl',
    label: 'Profit & loss — 12 months x 3 branches',
    targetMs: 2000,
    callsPerIteration: 36,
  },
  {
    key: 'branchComparison',
    label: 'Branch comparison — 5 branches',
    targetMs: 1000,
    callsPerIteration: 1,
  },
];

export interface ReportBenchmarkOptions {
  iterations?: number;
  pnlIterations?: number;
  branchComparisonIterations?: number;
  branches?: number;
  months?: number;
  daysPerMonth?: number;
  ordersPerBranchDay?: number;
  seed?: number;
}

export interface ReportBenchmarkEntry {
  key: ReportTarget['key'];
  label: string;
  targetMs: number;
  callsPerIteration: number;
  iterations: number;
  summary: LatencySummary;
  samplesMs: number[];
  iterationsAboveTarget: number;
  withinTargetOnThisMachine: boolean;
}

export interface ReportBenchmarkReport {
  indicativeOnly: true;
  notice: string;
  scope: string;
  environment: BenchmarkEnvironment;
  referenceProfile: ReferenceProfileComparison;
  dataset: {
    branches: number;
    months: number;
    daysPerMonth: number;
    dailyRollups: number;
    monthlyRollups: number;
    orders: number;
  };
  entries: ReportBenchmarkEntry[];
  notes: string[];
}

const REPORT_COMPANY_ID = 'company-bench-0001';
const REPORT_BRANCH_IDS = [
  'branch-bench-0001',
  'branch-bench-0002',
  'branch-bench-0003',
  'branch-bench-0004',
  'branch-bench-0005',
];

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface ReportOrderRow {
  id: string;
  companyId: string;
  branchId: string;
  cashierId: string;
  customerId: string | null;
  grandTotalPiasters: number;
  subtotalPiasters: number;
  taxTotalPiasters: number;
  discountTotalPiasters: number;
  createdAt: string;
}

interface ReportDataset {
  dailyRollups: DailySalesRollup[];
  monthlyRollups: MonthlySalesRollup[];
  orders: ReportOrderRow[];
}

function buildReportDataset(options: {
  branches: number;
  months: number;
  daysPerMonth: number;
  ordersPerBranchDay: number;
  random: () => number;
}): ReportDataset {
  const { branches, months, daysPerMonth, ordersPerBranchDay, random } = options;
  const branchIds = REPORT_BRANCH_IDS.slice(0, branches);
  const year = 2026;
  const dailyRollups: DailySalesRollup[] = [];
  const monthlyRollups: MonthlySalesRollup[] = [];
  const orders: ReportOrderRow[] = [];

  for (const branchId of branchIds) {
    for (let month = 1; month <= months; month += 1) {
      let monthRevenue = 0;
      let monthTax = 0;
      let monthDiscount = 0;
      let monthTransactions = 0;

      for (let day = 1; day <= daysPerMonth; day += 1) {
        const date = isoDate(year, month, day);
        const transactionCount = 80 + Math.floor(random() * 90);
        const revenue = transactionCount * (8000 + Math.floor(random() * 6000));
        const tax = Math.round(revenue * 0.14);
        const discount = Math.round(revenue * 0.02);

        dailyRollups.push({
          id: `daily-${branchId}-${date}`,
          companyId: REPORT_COMPANY_ID,
          branchId,
          date,
          grossRevenuePiasters: revenue,
          taxAmountPiasters: tax,
          discountAmountPiasters: discount,
          transactionCount,
          createdAt: new Date(`${date}T00:00:00.000Z`),
          updatedAt: new Date(`${date}T00:00:00.000Z`),
        });

        monthRevenue += revenue;
        monthTax += tax;
        monthDiscount += discount;
        monthTransactions += transactionCount;

        // Raw order rows exist only for the first branch, which is the one the
        // daily sales report reads; the rollup-backed reports never touch them.
        if (branchId === branchIds[0]) {
          for (let order = 0; order < ordersPerBranchDay; order += 1) {
            const grandTotal = 5000 + Math.floor(random() * 40000);
            const tax = Math.round(grandTotal * 0.14);
            const discount = Math.round(grandTotal * 0.02);
            orders.push({
              id: `order-${branchId}-${date}-${String(order).padStart(4, '0')}`,
              companyId: REPORT_COMPANY_ID,
              branchId,
              cashierId: 'cashier-bench-0001',
              customerId: null,
              grandTotalPiasters: grandTotal,
              subtotalPiasters: grandTotal - tax + discount,
              taxTotalPiasters: tax,
              discountTotalPiasters: discount,
              createdAt: `${date}T${String(8 + (order % 12)).padStart(2, '0')}:${String(order % 60).padStart(2, '0')}:00.000Z`,
            });
          }
        }
      }

      monthlyRollups.push({
        id: `monthly-${branchId}-${year}-${month}`,
        companyId: REPORT_COMPANY_ID,
        branchId,
        year,
        month,
        grossRevenuePiasters: monthRevenue,
        taxAmountPiasters: monthTax,
        discountAmountPiasters: monthDiscount,
        transactionCount: monthTransactions,
        createdAt: new Date(`${isoDate(year, month, 1)}T00:00:00.000Z`),
        updatedAt: new Date(`${isoDate(year, month, 1)}T00:00:00.000Z`),
      });
    }
  }

  return { dailyRollups, monthlyRollups, orders };
}

/**
 * Point lookup by (company, branch, date) — the access path served by the
 * `daily_sales_rollup` compound index in the real adapter.
 */
class InMemoryDailyRollupPointLookup {
  private readonly byKey = new Map<string, DailySalesRollup>();

  public constructor(private readonly rows: readonly DailySalesRollup[]) {
    for (const row of rows) {
      this.byKey.set(`${row.companyId}|${row.branchId}|${row.date}`, row);
    }
  }

  public async findByCompanyBranchDate(
    companyId: string,
    branchId: string,
    date: string,
  ): Promise<DailySalesRollup | null> {
    return this.byKey.get(`${companyId}|${branchId}|${date}`) ?? null;
  }

  /** Date-window scan; an empty branchId means every branch, as the Mongo adapter treats it. */
  public async findByCompanyBranchDateRange(
    companyId: string,
    branchId: string,
    fromDate: string,
    toDate: string,
  ): Promise<DailySalesRollup[]> {
    return this.rows.filter(
      (row) =>
        row.companyId === companyId &&
        (branchId === '' || row.branchId === branchId) &&
        row.date >= fromDate &&
        row.date <= toDate,
    );
  }
}

class InMemoryMonthlyRollupLookup {
  private readonly byKey = new Map<string, MonthlySalesRollup>();

  public constructor(rows: readonly MonthlySalesRollup[]) {
    for (const row of rows) {
      this.byKey.set(`${row.companyId}|${row.branchId}|${row.year}|${row.month}`, row);
    }
  }

  public async findByCompanyBranchYearMonth(
    companyId: string,
    branchId: string,
    year: number,
    month: number,
  ): Promise<MonthlySalesRollup | null> {
    return this.byKey.get(`${companyId}|${branchId}|${year}|${month}`) ?? null;
  }
}

class InMemoryReportOrderRangeScan {
  public constructor(private readonly rows: readonly ReportOrderRow[]) {}

  public async findByCompanyBranchDateRange(
    companyId: string,
    branchId: string,
    from: string,
    to: string,
  ): Promise<ReportOrderRow[]> {
    return this.rows.filter(
      (row) =>
        row.companyId === companyId &&
        row.branchId === branchId &&
        row.createdAt >= from &&
        row.createdAt <= to,
    );
  }
}

export async function runReportGenerationBenchmark(
  options: ReportBenchmarkOptions = {},
): Promise<ReportBenchmarkReport> {
  const iterations = options.iterations ?? 100;
  const pnlIterations = options.pnlIterations ?? 20;
  const branchComparisonIterations = options.branchComparisonIterations ?? 100;
  const branches = options.branches ?? 5;
  const months = options.months ?? 12;
  const daysPerMonth = options.daysPerMonth ?? 30;
  const ordersPerBranchDay = options.ordersPerBranchDay ?? 200;
  const seed = options.seed ?? 19;

  const random = createRandom(seed);
  const dataset = buildReportDataset({ branches, months, daysPerMonth, ordersPerBranchDay, random });

  const dailyRepo = new InMemoryDailyRollupPointLookup(dataset.dailyRollups);
  const monthlyRepo = new InMemoryMonthlyRollupLookup(dataset.monthlyRollups);
  const orderRepo = new InMemoryReportOrderRangeScan(dataset.orders);

  const dailyReport = new DailySalesSummaryReport(
    dailyRepo as unknown as MongoDailySalesRollupRepository,
    orderRepo as unknown as MongoReportOrderRepository,
  );
  const pnlReport = new ProfitAndLossReport(
    monthlyRepo as unknown as MongoMonthlySalesRollupRepository,
  );
  const branchReport = new BranchComparisonReport(
    dailyRepo as unknown as MongoDailySalesRollupRepository,
  );

  const environment = captureEnvironment();
  const referenceProfile = compareToReferenceProfile(environment);
  const entries: ReportBenchmarkEntry[] = [];

  const dailySamples: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const date = isoDate(2026, 1, (index % daysPerMonth) + 1);
    const startedAt = performance.now();
    await dailyReport.execute({
      companyId: REPORT_COMPANY_ID,
      branchId: REPORT_BRANCH_IDS[0],
      date,
    });
    dailySamples.push(performance.now() - startedAt);
  }

  const pnlSamples: number[] = [];
  for (let index = 0; index < pnlIterations; index += 1) {
    const startedAt = performance.now();
    for (let month = 1; month <= months; month += 1) {
      for (let branch = 0; branch < 3; branch += 1) {
        await pnlReport.execute({
          companyId: REPORT_COMPANY_ID,
          branchId: REPORT_BRANCH_IDS[branch],
          year: 2026,
          month,
        });
      }
    }
    pnlSamples.push(performance.now() - startedAt);
  }

  const branchSamples: number[] = [];
  for (let index = 0; index < branchComparisonIterations; index += 1) {
    const startedAt = performance.now();
    await branchReport.execute({
      companyId: REPORT_COMPANY_ID,
      from: isoDate(2026, 1, 1),
      to: isoDate(2026, 12, 31),
    });
    branchSamples.push(performance.now() - startedAt);
  }

  const measured: Record<ReportTarget['key'], number[]> = {
    dailySales: dailySamples,
    pnl: pnlSamples,
    branchComparison: branchSamples,
  };

  for (const target of REPORT_TARGETS) {
    const samples = measured[target.key];
    const summary = summarize(samples);
    entries.push({
      key: target.key,
      label: target.label,
      targetMs: target.targetMs,
      callsPerIteration: target.callsPerIteration,
      iterations: samples.length,
      summary,
      samplesMs: samples,
      iterationsAboveTarget: countAboveThreshold(samples, target.targetMs),
      withinTargetOnThisMachine: summary.p99Ms < target.targetMs,
    });
  }

  return {
    indicativeOnly: true,
    notice: INDICATIVE_ONLY_NOTICE,
    scope: REPORT_HARNESS_SCOPE,
    environment,
    referenceProfile,
    dataset: {
      branches,
      months,
      daysPerMonth,
      dailyRollups: dataset.dailyRollups.length,
      monthlyRollups: dataset.monthlyRollups.length,
      orders: dataset.orders.length,
    },
    entries,
    notes: [
      'Read models are in memory: MongoDB index seeks and document deserialisation are excluded, so these are floor numbers.',
      `Reference machine for a gate-grade run: ${NFR1_REFERENCE_MACHINE.cpuClass}, ` +
        `${NFR1_REFERENCE_MACHINE.memoryGiB} GB RAM, ${NFR1_REFERENCE_MACHINE.storage}.`,
      'The "all report queries under 200ms on the 12-month sample dataset" item needs a real database and EXPLAIN plans; it stays open.',
      'Profit & loss is one iteration of 36 calls (12 months x 3 branches), matching the TESTS.md target shape.',
    ],
  };
}

export function formatReportGenerationBenchmark(report: ReportBenchmarkReport): string {
  const lines: string[] = [];
  lines.push('Report query path benchmark — Phase 19 (targets from plan/phase-19-.../TESTS.md)');
  lines.push('='.repeat(78));
  lines.push(report.notice);
  lines.push('');
  lines.push(`Scope:        ${report.scope}`);
  lines.push(
    `Environment:  ${report.environment.cpuCores} core(s), ${report.environment.totalMemoryGiB} GiB RAM, ` +
      `${report.environment.cpuModel}, ${report.environment.platform}, node ${report.environment.nodeVersion}`,
  );
  lines.push(
    `Reference:    ${report.referenceProfile.isReferenceMachine ? 'MATCHES the NFR-1 reference profile' : 'DOES NOT match the NFR-1 reference profile'}`,
  );
  for (const deviation of report.referenceProfile.deviations) {
    lines.push(`              - ${deviation}`);
  }
  lines.push('');
  lines.push(
    `Dataset:      ${report.dataset.branches} branches x ${report.dataset.months} months x ${report.dataset.daysPerMonth} days ` +
      `= ${report.dataset.dailyRollups} daily rollups, ${report.dataset.monthlyRollups} monthly rollups, ` +
      `${report.dataset.orders} raw order rows`,
  );
  lines.push('');
  for (const entry of report.entries) {
    lines.push(`${entry.label} — target ${entry.targetMs}ms, ${entry.callsPerIteration} call(s)/iteration`);
    lines.push(`  ${formatSummary(entry.summary)}`);
    lines.push(
      `  iterations above target: ${entry.iterationsAboveTarget} | ` +
        `p99 vs target on this machine: ${entry.withinTargetOnThisMachine ? 'under' : 'over'} ` +
        '(indicative only, see notice)',
    );
  }
  lines.push('');
  lines.push('Notes:');
  for (const note of report.notes) {
    lines.push(`  - ${note}`);
  }
  return lines.join('\n');
}
