/**
 * The one place a sale's money is added up.
 *
 * The daily rollup, the shift summary rollup and the report services all fold
 * orders and refunds through these functions. A figure quoted for a shift and
 * the same figure quoted for the day it belongs to are therefore the same
 * arithmetic over the same rows, not two implementations that happen to agree
 * today.
 */

export interface TenderLine {
  tenderType: string;
  count: number;
  amountPiasters: number;
}

export interface SalesTotals {
  orders: number;
  revenuePiasters: number;
  taxPiasters: number;
  discountPiasters: number;
  tenderLines: TenderLine[];
}

export interface ReportTenderRow {
  tenderType: string;
  amountPiasters: number;
}

/** The order columns the reports layer needs, whatever the source document holds. */
export interface ReportOrderRow {
  id: string;
  grandTotalPiasters: number;
  taxTotalPiasters: number;
  discountTotalPiasters: number;
  /** Change handed back to the customer; it leaves the drawer with the tender it came from. */
  changePiasters?: number;
  payments?: readonly ReportTenderRow[];
}

export interface ReportRefundRow {
  amountPiasters: number;
  /** The tender the money went back through, when the source records one. */
  tenderType?: string | null;
}

export function emptySalesTotals(): SalesTotals {
  return { orders: 0, revenuePiasters: 0, taxPiasters: 0, discountPiasters: 0, tenderLines: [] };
}

function addTender(
  lines: readonly TenderLine[],
  tenderType: string,
  amountPiasters: number,
  count: number,
): TenderLine[] {
  const index = lines.findIndex((line) => line.tenderType === tenderType);
  if (index < 0) {
    if (amountPiasters === 0 && count === 0) return [...lines];
    return [...lines, { tenderType, count, amountPiasters }];
  }
  const next = [...lines];
  next[index] = {
    tenderType,
    count: next[index].count + count,
    amountPiasters: next[index].amountPiasters + amountPiasters,
  };
  return next;
}

/**
 * Adds one completed order to a running total.
 *
 * An order whose tender rows have not landed yet is still money in the drawer.
 * The daily report has always counted it as cash, so the shift report keeps the
 * same rule: the two splits stay comparable instead of one of them silently
 * dropping tenders the other one counted.
 */
export function applyOrder(totals: SalesTotals, order: ReportOrderRow): SalesTotals {
  const payments = order.payments ?? [];
  let tenderLines = totals.tenderLines;

  if (payments.length === 0) {
    tenderLines = addTender(tenderLines, 'cash', order.grandTotalPiasters, 1);
  } else {
    for (const payment of payments) {
      tenderLines = addTender(tenderLines, payment.tenderType, payment.amountPiasters, 1);
    }
    // Change is cash out of the drawer: the customer tendered it, the cashier
    // handed it back, so the drawer only ever holds the total. Subtracting it
    // here keeps the shift's expected cash equal to what is actually in the tin.
    const changePiasters = order.changePiasters ?? 0;
    if (changePiasters > 0) {
      tenderLines = addTender(tenderLines, 'cash', -changePiasters, 0);
    }
  }

  return {
    orders: totals.orders + 1,
    revenuePiasters: totals.revenuePiasters + order.grandTotalPiasters,
    taxPiasters: totals.taxPiasters + order.taxTotalPiasters,
    discountPiasters: totals.discountPiasters + order.discountTotalPiasters,
    tenderLines,
  };
}

/**
 * Takes an approved refund back out of a running total.
 *
 * Revenue drops by the refund. When the refund names the tender it was paid out
 * of, that tender drops too, so a shift's expected drawer cash is not overstated
 * by cash refunds. Tax and discount stay where the sale put them, which is what
 * the daily rollup has always done.
 */
export function applyRefund(totals: SalesTotals, refund: ReportRefundRow): SalesTotals {
  return {
    orders: totals.orders,
    revenuePiasters: totals.revenuePiasters - refund.amountPiasters,
    taxPiasters: totals.taxPiasters,
    discountPiasters: totals.discountPiasters,
    tenderLines: refund.tenderType
      ? addTender(totals.tenderLines, refund.tenderType, -refund.amountPiasters, 0)
      : totals.tenderLines,
  };
}

export function addTotals(left: SalesTotals, right: SalesTotals): SalesTotals {
  let tenderLines = left.tenderLines;
  for (const line of right.tenderLines) {
    tenderLines = addTender(tenderLines, line.tenderType, line.amountPiasters, line.count);
  }
  return {
    orders: left.orders + right.orders,
    revenuePiasters: left.revenuePiasters + right.revenuePiasters,
    taxPiasters: left.taxPiasters + right.taxPiasters,
    discountPiasters: left.discountPiasters + right.discountPiasters,
    tenderLines,
  };
}

export function aggregateOrders(orders: readonly ReportOrderRow[]): SalesTotals {
  return orders.reduce(applyOrder, emptySalesTotals());
}

/** Tender amounts by type: the shape every report exposes as its payment split. */
export function tenderSplit(totals: SalesTotals): Record<string, number> {
  const split: Record<string, number> = {};
  for (const line of totals.tenderLines) split[line.tenderType] = line.amountPiasters;
  return split;
}

export function tenderTotal(totals: SalesTotals, tenderType: string): number {
  return totals.tenderLines.find((line) => line.tenderType === tenderType)?.amountPiasters ?? 0;
}

/** The four figures the daily rollup stores, without tender detail. */
export interface DailyRollupFigures {
  grossRevenuePiasters: number;
  taxAmountPiasters: number;
  discountAmountPiasters: number;
  transactionCount: number;
}

export function totalsFromDailyRollup(rollup: DailyRollupFigures | null): SalesTotals {
  if (!rollup) return emptySalesTotals();
  return {
    orders: rollup.transactionCount,
    revenuePiasters: rollup.grossRevenuePiasters,
    taxPiasters: rollup.taxAmountPiasters,
    discountPiasters: rollup.discountAmountPiasters,
    tenderLines: [],
  };
}

export function totalsToDailyRollup(totals: SalesTotals): DailyRollupFigures {
  return {
    grossRevenuePiasters: totals.revenuePiasters,
    taxAmountPiasters: totals.taxPiasters,
    discountAmountPiasters: totals.discountPiasters,
    transactionCount: totals.orders,
  };
}
