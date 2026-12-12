/**
 * In-memory stand-ins for the accounting repositories.
 *
 * They behave like the Mongo ones where it matters for a test: entries are only
 * ever appended, the entry number is a per-company series, and a voucher series is
 * per branch and per kind. That is what lets the flow test below drive a whole
 * shop's day without a database.
 */
import type {
  Account,
  ExpenseCategory,
  JournalEntry,
  JournalSourceType,
  Voucher,
  VoucherKind,
} from '@packages/domain-accounting';
import type {
  AccountRepository,
  AccountingClock,
  ExpenseCategoryRepository,
  JournalEntryQuery,
  JournalEntryRepository,
  VoucherFilter,
  VoucherNumberAllocator,
  VoucherRepository,
} from './ports';

export class InMemoryAccountRepository implements AccountRepository {
  public readonly rows: Account[] = [];

  async findByCompany(companyId: string): Promise<Account[]> {
    return this.rows.filter((account) => account.companyId === companyId);
  }

  async findById(id: string, companyId: string): Promise<Account | null> {
    return this.rows.find((account) => account.id === id && account.companyId === companyId) ?? null;
  }

  async findByCode(companyId: string, code: string): Promise<Account | null> {
    return this.rows.find((account) => account.companyId === companyId && account.code === code) ?? null;
  }

  async save(account: Account): Promise<void> {
    this.rows.push(account);
  }
}

export class InMemoryJournalEntryRepository implements JournalEntryRepository {
  public readonly rows: JournalEntry[] = [];
  private readonly counters = new Map<string, number>();

  async findById(id: string, companyId: string): Promise<JournalEntry | null> {
    return this.rows.find((entry) => entry.id === id && entry.companyId === companyId) ?? null;
  }

  async findBySource(
    companyId: string,
    sourceType: JournalSourceType,
    sourceId: string,
  ): Promise<JournalEntry | null> {
    return (
      this.rows.find(
        (entry) =>
          entry.companyId === companyId &&
          entry.sourceType === sourceType &&
          entry.sourceId === sourceId,
      ) ?? null
    );
  }

  async findUpTo(
    companyId: string,
    to: string,
    query?: JournalEntryQuery,
  ): Promise<JournalEntry[]> {
    const limit = Date.parse(to);
    return this.rows
      .filter((entry) => entry.companyId === companyId && Date.parse(entry.occurredAt) <= limit)
      .filter((entry) => (query?.branchId ? entry.branchId === query.branchId : true))
      .filter((entry) =>
        query?.accountId
          ? entry.lines.some((line) => line.accountId === query.accountId)
          : true,
      )
      .slice()
      .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  }

  async append(entry: JournalEntry): Promise<void> {
    this.rows.push(entry);
  }

  async markReversed(entryId: string, companyId: string, reversedByEntryId: string): Promise<void> {
    const entry = this.rows.find((row) => row.id === entryId && row.companyId === companyId);
    if (!entry) throw new Error(`no entry ${entryId}`);
    entry.markReversedBy(reversedByEntryId);
  }

  async nextEntryNumber(companyId: string): Promise<string> {
    const next = (this.counters.get(companyId) ?? 0) + 1;
    this.counters.set(companyId, next);
    return `JE-${String(next).padStart(6, '0')}`;
  }
}

export class InMemoryVoucherRepository implements VoucherRepository {
  public readonly rows: Voucher[] = [];

  async findById(id: string, companyId: string): Promise<Voucher | null> {
    return this.rows.find((voucher) => voucher.id === id && voucher.companyId === companyId) ?? null;
  }

  async findByCompany(companyId: string, filter?: VoucherFilter): Promise<Voucher[]> {
    return this.rows
      .filter((voucher) => voucher.companyId === companyId)
      .filter((voucher) => (filter?.branchId ? voucher.branchId === filter.branchId : true))
      .filter((voucher) => (filter?.kind ? voucher.kind === filter.kind : true))
      .filter((voucher) =>
        filter?.from ? Date.parse(voucher.occurredAt) >= Date.parse(filter.from) : true,
      )
      .filter((voucher) =>
        filter?.to ? Date.parse(voucher.occurredAt) <= Date.parse(filter.to) : true,
      )
      .slice()
      .sort((a, b) => b.seriesValue - a.seriesValue)
      .slice(0, filter?.limit ?? 100);
  }

  async save(voucher: Voucher): Promise<void> {
    const index = this.rows.findIndex((row) => row.id === voucher.id);
    if (index >= 0) this.rows[index] = voucher;
    else this.rows.push(voucher);
  }
}

export class InMemoryVoucherNumberAllocator implements VoucherNumberAllocator {
  private readonly counters = new Map<string, number>();

  async next(input: {
    companyId: string;
    branchId: string;
    kind: VoucherKind;
  }): Promise<{ seriesNumber: string; seriesValue: number }> {
    const key = `${input.companyId}|${input.branchId}|${input.kind}`;
    const value = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, value);
    const prefix = input.kind === 'receipt' ? 'RV' : 'PV';
    return { seriesNumber: `${prefix}-${String(value).padStart(6, '0')}`, seriesValue: value };
  }
}

export class InMemoryExpenseCategoryRepository implements ExpenseCategoryRepository {
  public readonly rows: ExpenseCategory[] = [];

  async findByCompany(companyId: string): Promise<ExpenseCategory[]> {
    return this.rows.filter((category) => category.companyId === companyId);
  }

  async findById(id: string, companyId: string): Promise<ExpenseCategory | null> {
    return this.rows.find((category) => category.id === id && category.companyId === companyId) ?? null;
  }

  async save(category: ExpenseCategory): Promise<void> {
    this.rows.push(category);
  }
}

export function fixedClock(at: string): AccountingClock {
  return { now: () => at };
}
