import {
  ChartOfAccounts,
  JournalEntry,
  Voucher,
  VoucherPosting,
  type VoucherKind,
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

export interface IssueVoucherInput {
  companyId: string;
  branchId: string;
  amountPiasters: number;
  occurredAt?: string;
  /** Who the money came from or went to, in the words written on the paper. */
  partyName: string;
  description: string;
  /** The drawer or bank. Absent means this branch's cash account. */
  cashAccountId?: string | null;
  /** What the money was for, or where it came from. */
  contraAccountId?: string | null;
  /** A spending category, which decides the contra account instead. */
  expenseCategoryId?: string | null;
  /**
   * What a payment was for, when it is not an expense at all.
   *
   * Rent paid three months ahead is an asset until the months are used, and a
   * deposit paid to a landlord or a utility is an asset the shop expects back.
   * Neither is a cost, so neither goes to an expense account: the purpose picks
   * 116 or 117 instead of a category.
   */
  purpose?: PaymentPurpose | null;
  createdByUserId: string;
  approvedByUserId: string;
}

/** The two payments that are not expenses. */
export type PaymentPurpose = 'prepaid_expense' | 'deposit_paid';

const PURPOSE_ROLE: Record<PaymentPurpose, 'prepaid_expenses' | 'deposits_paid'> = {
  prepaid_expense: 'prepaid_expenses',
  deposit_paid: 'deposits_paid',
};

export interface IssuedVoucher {
  voucher: Voucher;
  entry: JournalEntry;
}

export interface VoucherDeps {
  accounts: AccountRepository;
  entries: JournalEntryRepository;
  vouchers: VoucherRepository;
  numbers: VoucherNumberAllocator;
  categories: ExpenseCategoryRepository;
  audit: AccountingAuditPort | null;
  clock: AccountingClock;
}

/**
 * The work both vouchers share: resolve the two accounts, take a number from the
 * branch's own series, post the entry, then write the paper.
 *
 * The entry is written first and the voucher second, because the voucher points at
 * the entry. A failure between the two leaves a posting with no paper, which is
 * visible in the ledger and can be traced; the reverse would leave a numbered
 * voucher that moved nothing.
 */
export async function issueVoucher(
  deps: VoucherDeps,
  kind: VoucherKind,
  input: IssueVoucherInput,
): Promise<IssuedVoucher> {
  const chart = ChartOfAccounts.of(await deps.accounts.findByCompany(input.companyId));

  const cashAccount = input.cashAccountId
    ? chart.requirePostable(input.cashAccountId)
    : chart.requireRole('cash', input.branchId);

  let contraAccountId = input.contraAccountId ?? null;
  if (input.expenseCategoryId) {
    const category = await deps.categories.findById(input.expenseCategoryId, input.companyId);
    if (!category) {
      throw new Error(`No expense category with id ${input.expenseCategoryId}.`);
    }
    contraAccountId = category.accountId;
  }
  if (kind === 'payment' && input.purpose) {
    if (contraAccountId || input.expenseCategoryId) {
      throw new Error(
        'A payment is either an expense or a prepayment, not both: name a category, or a purpose, or the account.',
      );
    }
    contraAccountId = chart.requireRole(PURPOSE_ROLE[input.purpose], null).id;
  }
  if (!contraAccountId) {
    throw new Error(
      kind === 'receipt'
        ? 'A receipt voucher has to say where the money came from: name the account it credits.'
        : 'A payment voucher has to say what the money was spent on: name a category or the account it debits.',
    );
  }
  const contraAccount = chart.requirePostable(contraAccountId);

  const occurredAt = input.occurredAt ?? deps.clock.now();
  const series = await deps.numbers.next({
    companyId: input.companyId,
    branchId: input.branchId,
    kind,
  });

  const lines = VoucherPosting.lines(
    {
      kind,
      amountPiasters: input.amountPiasters,
      cashAccountId: cashAccount.id,
      contraAccountId: contraAccount.id,
      partyName: input.partyName,
      description: input.description,
    },
    chart,
  );

  const entryNumber = await deps.entries.nextEntryNumber(input.companyId, occurredAt);
  const entry = JournalEntry.post({
    companyId: input.companyId,
    branchId: input.branchId,
    entryNumber,
    occurredAt,
    memo: `${kind === 'receipt' ? 'سند قبض' : 'سند صرف'} ${series.seriesNumber}: ${input.partyName} - ${input.description}`,
    sourceType: kind === 'receipt' ? 'receipt_voucher' : 'payment_voucher',
    sourceId: series.seriesNumber,
    sourceReference: series.seriesNumber,
    lines,
    createdByUserId: input.createdByUserId,
    now: deps.clock.now(),
  });

  const voucher = Voucher.issue({
    companyId: input.companyId,
    branchId: input.branchId,
    kind,
    seriesNumber: series.seriesNumber,
    seriesValue: series.seriesValue,
    occurredAt,
    partyName: input.partyName,
    amountPiasters: input.amountPiasters,
    cashAccountId: cashAccount.id,
    contraAccountId: contraAccount.id,
    expenseCategoryId: input.expenseCategoryId ?? null,
    description: input.description,
    createdByUserId: input.createdByUserId,
    approvedByUserId: input.approvedByUserId,
    journalEntryId: entry.id,
    now: deps.clock.now(),
  });

  await deps.entries.append(entry);
  await deps.vouchers.save(voucher);

  if (deps.audit) {
    await deps.audit.record({
      companyId: input.companyId,
      actorUserId: input.createdByUserId,
      action: 'accounting.voucher.posted',
      entityType: 'voucher',
      entityId: voucher.id,
      detail: {
        kind,
        seriesNumber: voucher.seriesNumber,
        amountPiasters: voucher.amountPiasters,
        approvedByUserId: voucher.approvedByUserId,
        journalEntryNumber: entry.entryNumber,
      },
    });
  }

  return { voucher, entry };
}
