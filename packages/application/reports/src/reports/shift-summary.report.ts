import type { MongoShiftSummaryRollupRepository, ShiftSummaryRollup } from '../ports';
import type { TenderLine } from '../rollups/sales-totals';
import { tenderSplit, tenderTotal } from '../rollups/sales-totals';
import { computeShiftKpis, type KpiResult } from '../kpi-registry';

export interface ShiftSummaryReportInput {
  companyId: string;
  branchId: string;
  shiftSessionId: string;
  cashierId: string;
  /** 1-based position of the shift in its branch's day, when it was resolved by number. */
  shiftNumber?: number | null;
}

export interface ShiftSummaryReportOutput {
  shiftSessionId: string;
  shiftNumber: number | null;
  branchId: string;
  cashierId: string;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt: string | null;
  /** When the read model was last written, shown as the report's as-of time. */
  asOf: string;
  /** The figures the daily sales report exposes, over this shift's orders only. */
  totalOrders: number;
  totalRevenue: number;
  totalTax: number;
  totalDiscount: number;
  paymentMethodSplit: Record<string, number>;
  tenderLines: TenderLine[];
  returnsCount: number;
  returnsTotalPiasters: number;
  /** Cash reconciliation: what the drawer started with, held and was counted at. */
  openingFloatPiasters: number;
  countedCashPiasters: number | null;
  expectedCashPiasters: number;
  variancePiasters: number | null;
  kpis: KpiResult[];
}

export class ShiftNotRecordedError extends Error {
  public constructor(public readonly shiftSessionId: string) {
    super(`Shift ${shiftSessionId} has no recorded takings.`);
    this.name = 'ShiftNotRecordedError';
  }
}

type ShiftSummaryReader = Pick<MongoShiftSummaryRollupRepository, 'findByShift'>;

/**
 * One shift's takings, read from the shift summary read model.
 *
 * The figures come from the same fold the daily report uses (see
 * `rollups/sales-totals`), so a shift's revenue and the same orders inside the
 * daily report cannot disagree. Nothing is summed here: the read model already
 * holds the running total, and this service only reads it, splits it and works
 * out the drawer variance.
 */
export class ShiftSummaryReport {
  constructor(private readonly shiftSummaryRepo: ShiftSummaryReader) {}

  async execute(input: ShiftSummaryReportInput): Promise<ShiftSummaryReportOutput> {
    const rollup = await this.shiftSummaryRepo.findByShift({
      companyId: input.companyId,
      branchId: input.branchId,
      shiftSessionId: input.shiftSessionId,
      cashierId: input.cashierId,
    });
    if (!rollup) throw new ShiftNotRecordedError(input.shiftSessionId);

    return this.toOutput(rollup, input.shiftNumber ?? null);
  }

  private toOutput(
    rollup: ShiftSummaryRollup,
    shiftNumber: number | null,
  ): ShiftSummaryReportOutput {
    // What the drawer should hold: the float it started with, plus the cash the
    // shift took (refunds paid out in cash have already been taken back out of
    // the cash tender line by the projection).
    const expectedCashPiasters = rollup.openingCashPiasters + tenderTotal(rollup.totals, 'cash');
    const countedCashPiasters = rollup.closingCashPiasters;
    const variancePiasters =
      countedCashPiasters === null ? null : countedCashPiasters - expectedCashPiasters;

    const figures = {
      totalOrders: rollup.totals.orders,
      totalRevenue: rollup.totals.revenuePiasters,
      totalTax: rollup.totals.taxPiasters,
      totalDiscount: rollup.totals.discountPiasters,
    };

    return {
      shiftSessionId: rollup.shiftSessionId,
      shiftNumber,
      branchId: rollup.branchId,
      cashierId: rollup.cashierId,
      status: rollup.status,
      openedAt: rollup.openedAt,
      closedAt: rollup.closedAt,
      asOf: rollup.updatedAt.toISOString(),
      ...figures,
      paymentMethodSplit: tenderSplit(rollup.totals),
      tenderLines: rollup.totals.tenderLines,
      returnsCount: rollup.returnsCount,
      returnsTotalPiasters: rollup.returnsTotalPiasters,
      openingFloatPiasters: rollup.openingCashPiasters,
      countedCashPiasters,
      expectedCashPiasters,
      variancePiasters,
      kpis: computeShiftKpis({
        orderCount: figures.totalOrders,
        revenuePiasters: figures.totalRevenue,
        taxPiasters: figures.totalTax,
        discountPiasters: figures.totalDiscount,
        returnsTotalPiasters: rollup.returnsTotalPiasters,
        openingFloatPiasters: rollup.openingCashPiasters,
        countedCashPiasters,
        expectedCashPiasters,
        variancePiasters,
      }),
    };
  }
}
