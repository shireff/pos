import type { ShiftSummaryRollup } from '../ports';
import type { ReportOrderRow, ReportRefundRow } from './sales-totals';
import { applyOrder, applyRefund, emptySalesTotals } from './sales-totals';

/**
 * The shift summary read model, built one tender at a time.
 *
 * These are pure functions so the projection worker, the close-time backfill and
 * the tests all run the same steps: load the shift's row, fold in what just
 * happened, save it back.
 */

/** What identifies the shift a tender belongs to. */
export interface ShiftKey {
  companyId: string;
  branchId: string;
  shiftSessionId: string;
  cashierId: string;
  openedAt: string;
  openingCashPiasters: number;
}

export function emptyShiftRollup(
  key: ShiftKey,
  id: string,
  now: Date = new Date(),
): ShiftSummaryRollup {
  return {
    id,
    companyId: key.companyId,
    branchId: key.branchId,
    shiftSessionId: key.shiftSessionId,
    cashierId: key.cashierId,
    status: 'open',
    openedAt: key.openedAt,
    closedAt: null,
    openingCashPiasters: key.openingCashPiasters,
    closingCashPiasters: null,
    totals: emptySalesTotals(),
    returnsCount: 0,
    returnsTotalPiasters: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function applyOrderToShift(
  rollup: ShiftSummaryRollup,
  order: ReportOrderRow,
  now: Date = new Date(),
): ShiftSummaryRollup {
  return { ...rollup, totals: applyOrder(rollup.totals, order), updatedAt: now };
}

export function recordReturnOnShift(
  rollup: ShiftSummaryRollup,
  refund: ReportRefundRow,
  now: Date = new Date(),
): ShiftSummaryRollup {
  return {
    ...rollup,
    totals: applyRefund(rollup.totals, refund),
    returnsCount: rollup.returnsCount + 1,
    returnsTotalPiasters: rollup.returnsTotalPiasters + refund.amountPiasters,
    updatedAt: now,
  };
}

/** A refund as it sits on the order it came from. */
export interface ReportReturnRow {
  status: string;
  refundAmountPiasters: number;
  refundMethod: string | null;
}

export interface ReportOrderWithReturns extends ReportOrderRow {
  returns?: readonly ReportReturnRow[];
}

/**
 * A whole shift folded from the orders that carry its id.
 *
 * Used when a shift closes and its row has no takings yet: the app was off, or
 * the row was added after the sales. Every order carrying the shift id was
 * completed in that shift, and a later void leaves it in the daily figures too,
 * so the backfill counts what the daily report counted.
 */
export function rollupFromOrders(
  key: ShiftKey,
  id: string,
  orders: readonly ReportOrderWithReturns[],
  now: Date = new Date(),
): ShiftSummaryRollup {
  let rollup = emptyShiftRollup(key, id, now);
  for (const order of orders) {
    rollup = applyOrderToShift(rollup, order, now);
    for (const returnEntity of order.returns ?? []) {
      if (returnEntity.status !== 'approved') continue;
      rollup = recordReturnOnShift(
        rollup,
        {
          amountPiasters: returnEntity.refundAmountPiasters,
          tenderType: returnEntity.refundMethod,
        },
        now,
      );
    }
  }
  return rollup;
}

export function closeShiftRollup(
  rollup: ShiftSummaryRollup,
  close: { closingCashPiasters: number; closedAt: string },
  now: Date = new Date(),
): ShiftSummaryRollup {
  return {
    ...rollup,
    status: 'closed',
    closedAt: close.closedAt,
    closingCashPiasters: close.closingCashPiasters,
    updatedAt: now,
  };
}
