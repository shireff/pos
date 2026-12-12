import {
  AccountingError,
  ChartOfAccounts,
  JournalEntry,
  Voucher,
  VoucherPosting,
} from '@packages/domain-accounting';
import type {
  AccountRepository,
  AccountingAuditPort,
  AccountingClock,
  ExpenseCategoryRepository,
  JournalEntryRepository,
  VoucherNumberAllocator,
  VoucherRepository,
} from '../ports';
import { SYSTEM_CLOCK } from '../ports';

export interface ReverseVoucherInput {
  companyId: string;
  voucherId: string;
  reason: string;
  reversedByUserId: string;
}

export interface ReversalResult {
  original: Voucher;
  contra: Voucher;
  entry: JournalEntry;
}

/**
 * Undoes a voucher without touching it.
 *
 * The contra voucher is a real voucher of the opposite kind with its own number,
 * and the original keeps every figure it was posted with; only its status and the
 * pointer to the contra change. Both halves stay in the book and on the paper
 * trail, which is the difference between a correction and a deletion.
 */
export class ReverseVoucher {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly entries: JournalEntryRepository,
    private readonly vouchers: VoucherRepository,
    private readonly numbers: VoucherNumberAllocator,
    private readonly categories: ExpenseCategoryRepository,
    private readonly audit: AccountingAuditPort | null = null,
    private readonly clock: AccountingClock = SYSTEM_CLOCK,
  ) {}

  public async execute(input: ReverseVoucherInput): Promise<ReversalResult> {
    const original = await this.vouchers.findById(input.voucherId, input.companyId);
    if (!original) {
      throw new Error(`No voucher with id ${input.voucherId}.`);
    }
    if (original.status === 'reversed') {
      throw new AccountingError(
        'VOUCHER_ALREADY_REVERSED',
        `Voucher ${original.seriesNumber} has already been reversed.`,
        { voucherId: original.id },
      );
    }
    if (original.isReversal) {
      throw new AccountingError(
        'VOUCHER_ALREADY_REVERSED',
        `${original.seriesNumber} is itself a reversal. Issue a new voucher rather than reversing a reversal, or the trail stops reading in order.`,
        { voucherId: original.id },
      );
    }
    const reason = input.reason.trim();
    if (reason === '') {
      throw new AccountingError('VOUCHER_REASON_REQUIRED', 'A reversal needs a reason, in words.');
    }

    const chart = ChartOfAccounts.of(await this.accounts.findByCompany(input.companyId));
    const contraKind = original.kind === 'receipt' ? 'payment' : 'receipt';
    const occurredAt = this.clock.now();
    const series = await this.numbers.next({
      companyId: input.companyId,
      branchId: original.branchId,
      kind: contraKind,
    });

    const lines = VoucherPosting.lines(
      {
        kind: contraKind,
        amountPiasters: original.amountPiasters,
        cashAccountId: original.cashAccountId,
        contraAccountId: original.contraAccountId,
        partyName: original.partyName,
        description: `عكس ${original.seriesNumber}: ${reason}`,
      },
      chart,
    );

    const entryNumber = await this.entries.nextEntryNumber(input.companyId, occurredAt);
    const entry = JournalEntry.post({
      companyId: input.companyId,
      branchId: original.branchId,
      entryNumber,
      occurredAt,
      memo: `عكس ${original.seriesNumber}: ${reason}`,
      sourceType: contraKind === 'receipt' ? 'receipt_voucher' : 'payment_voucher',
      sourceId: series.seriesNumber,
      sourceReference: series.seriesNumber,
      lines,
      reversesEntryId: original.journalEntryId,
      createdByUserId: input.reversedByUserId,
      now: occurredAt,
    });

    const contra = Voucher.issue({
      companyId: input.companyId,
      branchId: original.branchId,
      kind: contraKind,
      seriesNumber: series.seriesNumber,
      seriesValue: series.seriesValue,
      occurredAt,
      partyName: original.partyName,
      amountPiasters: original.amountPiasters,
      cashAccountId: original.cashAccountId,
      contraAccountId: original.contraAccountId,
      expenseCategoryId: original.expenseCategoryId,
      description: `عكس ${original.seriesNumber}: ${reason}`,
      createdByUserId: input.reversedByUserId,
      approvedByUserId: input.reversedByUserId,
      journalEntryId: entry.id,
      reversesVoucherId: original.id,
      reversalReason: reason,
      now: occurredAt,
    });

    original.markReversedBy(contra.id);

    await this.entries.append(entry);
    await this.vouchers.save(contra);
    await this.vouchers.save(original);
    await this.entries.markReversed(original.journalEntryId, input.companyId, entry.id);

    if (this.audit) {
      await this.audit.record({
        companyId: input.companyId,
        actorUserId: input.reversedByUserId,
        action: 'accounting.voucher.reversed',
        entityType: 'voucher',
        entityId: original.id,
        detail: {
          seriesNumber: original.seriesNumber,
          contraSeriesNumber: contra.seriesNumber,
          amountPiasters: original.amountPiasters,
          reason,
        },
      });
    }

    return { original, contra, entry };
  }
}
