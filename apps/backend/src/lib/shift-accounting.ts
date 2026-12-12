import {
  ChartOfAccounts,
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
