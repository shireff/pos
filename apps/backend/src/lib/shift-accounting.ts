import {
  ChartOfAccounts,
  SaleReturnPosting,
  ShiftCashTransfer,
  ShiftCashVariance,
  type JournalLine,
  type JournalSourceType,
} from '@packages/domain-accounting';
import { getAccountingDeps } from './accounting-deps';

/**
 * The books side of opening and closing a shift.
 *
 * The float leaves the safe into the branch's own drawer at opening and comes back
 * at closing, and a drawer that does not count to what the books say leaves the
 * difference on فروق الخزينة. The lines themselves are the accounting lane's
 * (`ShiftCashTransfer`, `ShiftCashVariance`); this only names the document that
 * caused them, so a retried request posts nothing twice.
 *
 * A shop whose chart is not seeded yet must still be able to open a shift: the
 * counter is not blocked by the books. What happened is returned instead of
 * thrown, so the closure can say "not posted" rather than pretending.
 */
export interface ShiftPostingOutcome {
  posted: boolean;
  entryNumber: string | null;
  problem: string | null;
}

const NOTHING: ShiftPostingOutcome = { posted: false, entryNumber: null, problem: null };

async function post(
  input: {
    companyId: string;
    branchId: string;
    sourceType: JournalSourceType;
    sourceId: string;
    occurredAt: string;
    memo: string;
    createdByUserId: string | null;
  },
  build: (chart: ChartOfAccounts) => JournalLine[],
): Promise<ShiftPostingOutcome> {
  const deps = getAccountingDeps();
  try {
    const accounts = await deps.accounts.findByCompany(input.companyId);
    if (accounts.length === 0) {
      return { posted: false, entryNumber: null, problem: 'chart_not_seeded' };
    }
    const lines = build(ChartOfAccounts.of(accounts));
    if (lines.length === 0) return NOTHING;
    const result = await deps.postEntry.execute({
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      occurredAt: input.occurredAt,
      memo: input.memo,
      lines,
      createdByUserId: input.createdByUserId,
    });
    return { posted: result.posted, entryNumber: result.entryNumber, problem: null };
  } catch (error) {
    // The shift itself already happened; the books say why they could not follow.
    return {
      posted: false,
      entryNumber: null,
      problem: error instanceof Error ? error.message : 'posting_failed',
    };
  }
}

/** The float leaves the safe into this branch's drawer. */
export function postShiftOpened(input: {
  companyId: string;
  branchId: string;
  shiftId: string;
  amountPiasters: number;
  openedAt: string;
  cashierId: string;
}): Promise<ShiftPostingOutcome> {
  return post(
    {
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'shift_open',
      sourceId: `shift-open:${input.shiftId}`,
      occurredAt: input.openedAt,
      memo: `عهدة افتتاح وردية ${input.shiftId}`,
      createdByUserId: input.cashierId,
    },
    (chart) =>
      ShiftCashTransfer.openLines(
        { branchId: input.branchId, amountPiasters: input.amountPiasters, shiftId: input.shiftId },
        chart,
      ),
  );
}

/**
 * The counted cash goes back to the safe, and the difference goes to فروق الخزينة.
 *
 * Two entries, two source keys: the transfer is the money that exists, the variance
 * is what does not match, and a reader can see either without the other.
 */
export async function postShiftClosed(input: {
  companyId: string;
  branchId: string;
  shiftId: string;
  countedPiasters: number;
  expectedPiasters: number;
  closedAt: string;
  cashierId: string;
}): Promise<ShiftPostingOutcome> {
  const transfer = await post(
    {
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'shift_close',
      sourceId: `shift-close:${input.shiftId}`,
      occurredAt: input.closedAt,
      memo: `إغلاق وردية ${input.shiftId}`,
      createdByUserId: input.cashierId,
    },
    (chart) =>
      ShiftCashTransfer.closeLines(
        { branchId: input.branchId, amountPiasters: input.countedPiasters, shiftId: input.shiftId },
        chart,
      ),
  );
  const variance = await post(
    {
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'shift_variance',
      sourceId: `shift-variance:${input.shiftId}`,
      occurredAt: input.closedAt,
      memo: `فرق خزينة وردية ${input.shiftId}`,
      createdByUserId: input.cashierId,
    },
    (chart) =>
      ShiftCashVariance.lines(
        {
          branchId: input.branchId,
          shiftId: input.shiftId,
          expectedPiasters: input.expectedPiasters,
          countedPiasters: input.countedPiasters,
        },
        chart,
      ),
  );
  return {
    posted: transfer.posted || variance.posted,
    entryNumber: transfer.entryNumber ?? variance.entryNumber,
    problem: transfer.problem ?? variance.problem,
  };
}

/**
 * A return, in the books.
 *
 * The lines are the accounting lane's (`SaleReturnPosting`): revenue comes off
 * against مردودات المبيعات, the output tax comes back off, the customer is paid
 * through the rail the sale came in on, and with stock the goods come back into
 * inventory at the cost the sale recorded. The cost is passed in rather than looked
 * up here, so the figure that was posted on the sale is the figure that is reversed.
 */
export async function postReturn(input: {
  companyId: string;
  branchId: string;
  returnEntity: {
    id: string;
    originalOrderId: string;
    refundAmountPiasters: number;
    refundMethod: string;
    createdAt: string;
    approvedByUserId: string | null;
  };
  order: {
    id: string;
    invoiceNumber: string | null;
    taxTotalPiasters: number;
    grandTotalPiasters: number;
  };
  costPiasters: number;
  approvedByUserId: string;
}): Promise<ShiftPostingOutcome> {
  // What came back is what the customer was given, tax included, so the tax on it
  // is that amount in the proportion the sale charged tax. A sale with no tax
  // returns all of it as net.
  const refund = input.returnEntity.refundAmountPiasters;
  const safeTax =
    input.order.grandTotalPiasters > 0
      ? Math.min(
          Math.round((refund * input.order.taxTotalPiasters) / input.order.grandTotalPiasters),
          refund,
        )
      : 0;
  const netPiasters = refund - safeTax;

  return post(
    {
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'sale_return',
      sourceId: `sale-return:${input.returnEntity.id}`,
      occurredAt: input.returnEntity.createdAt,
      memo: `مرتجع ${input.order.invoiceNumber ?? input.order.id}`,
      createdByUserId: input.approvedByUserId,
    },
    (chart) =>
      SaleReturnPosting.lines(
        {
          branchId: input.branchId,
          returnId: input.returnEntity.id,
          originalOrderId: input.returnEntity.originalOrderId,
          netPiasters,
          taxPiasters: safeTax,
          refundPiasters: input.returnEntity.refundAmountPiasters,
          costPiasters: input.costPiasters,
          refundMethod: input.returnEntity.refundMethod as never,
          reference: input.order.invoiceNumber,
        },
        chart,
      ),
  );
}
