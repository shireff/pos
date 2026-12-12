import type {
  Account,
  ExpenseCategory,
  JournalEntry,
  JournalSourceType,
  Voucher,
  VoucherKind,
} from '@packages/domain-accounting';

export interface AccountRepository {
  findByCompany(companyId: string): Promise<Account[]>;
  findById(id: string, companyId: string): Promise<Account | null>;
  findByCode(companyId: string, code: string): Promise<Account | null>;
  save(account: Account): Promise<void>;
}

export interface JournalEntryQuery {
  /** Only entries for one branch, when a report is per shop. */
  branchId?: string;
  /** Only entries touching one account. */
  accountId?: string;
}

/**
 * The book itself.
 *
 * There is an append and there is no update of amounts: the only write after a
 * posting is the pointer to the entry that reversed it, which is why the
 * repository exposes that as its own named method instead of a general save.
 */
export interface JournalEntryRepository {
  findById(id: string, companyId: string): Promise<JournalEntry | null>;
  findBySource(
    companyId: string,
    sourceType: JournalSourceType,
    sourceId: string,
  ): Promise<JournalEntry | null>;
  /** Every entry up to and including `to`, oldest first. Opening balances come from here. */
  findUpTo(companyId: string, to: string, query?: JournalEntryQuery): Promise<JournalEntry[]>;
  append(entry: JournalEntry): Promise<void>;
  markReversed(entryId: string, companyId: string, reversedByEntryId: string): Promise<void>;
  nextEntryNumber(companyId: string, occurredAt: string): Promise<string>;
}

export interface VoucherFilter {
  branchId?: string;
  kind?: VoucherKind;
  from?: string;
  to?: string;
  limit?: number;
}

export interface VoucherRepository {
  findById(id: string, companyId: string): Promise<Voucher | null>;
  findByCompany(companyId: string, filter?: VoucherFilter): Promise<Voucher[]>;
  save(voucher: Voucher): Promise<void>;
}

/**
 * The voucher series, one per branch and per kind.
 *
 * Allocation is atomic and gap-free in the implementation: a voucher number is
 * quoted on paper and in a tax file, and a missing number in a series is a
 * question the shop would have to answer.
 */
export interface VoucherNumberAllocator {
  next(input: {
    companyId: string;
    branchId: string;
    kind: VoucherKind;
  }): Promise<{ seriesNumber: string; seriesValue: number }>;
}

export interface ExpenseCategoryRepository {
  findByCompany(companyId: string): Promise<ExpenseCategory[]>;
  findById(id: string, companyId: string): Promise<ExpenseCategory | null>;
  save(category: ExpenseCategory): Promise<void>;
}

/** The trail a voucher leaves behind. Optional: a book without an audit sink still posts. */
export interface AccountingAuditEntry {
  companyId: string;
  actorUserId: string;
  action: 'accounting.voucher.posted' | 'accounting.voucher.reversed' | 'accounting.chart.changed';
  entityType: 'voucher' | 'journal_entry' | 'account';
  entityId: string;
  detail: Record<string, string | number | boolean | null>;
}

export interface AccountingAuditPort {
  record(entry: AccountingAuditEntry): Promise<void>;
}

export interface AccountingClock {
  now(): string;
}

export const SYSTEM_CLOCK: AccountingClock = {
  now: () => new Date().toISOString(),
};
