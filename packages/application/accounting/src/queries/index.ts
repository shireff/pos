import {
  CashBookService,
  ChartOfAccounts,
  ExpenseReportService,
  TrialBalanceService,
  type Account,
  type CashBook,
  type ChartNode,
  type ExpenseCategory,
  type ExpenseReport,
  type TrialBalance,
  type Voucher,
} from '@packages/domain-accounting';
import type {
  AccountRepository,
  ExpenseCategoryRepository,
  JournalEntryRepository,
  VoucherFilter,
  VoucherRepository,
} from '../ports';

export interface ChartView {
  accounts: Account[];
  tree: ChartNode[];
  categories: ExpenseCategory[];
  /** True once the company has a chart to post to. The screen uses it to offer the seed. */
  seeded: boolean;
}

/** شجرة الحسابات, as the screen draws it. */
export class GetChartOfAccounts {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly categories: ExpenseCategoryRepository,
  ) {}

  public async execute(input: { companyId: string }): Promise<ChartView> {
    const accounts = await this.accounts.findByCompany(input.companyId);
    const categories = await this.categories.findByCompany(input.companyId);
    const chart = ChartOfAccounts.of(accounts);
    return {
      accounts,
      tree: chart.tree(),
      categories,
      seeded: accounts.length > 0,
    };
  }
}

/** ميزان المراجعة for a period. */
export class GetTrialBalance {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly entries: JournalEntryRepository,
  ) {}

  public async execute(input: {
    companyId: string;
    from: string;
    to: string;
    branchId?: string;
  }): Promise<TrialBalance> {
    const accounts = await this.accounts.findByCompany(input.companyId);
    const entries = await this.entries.findUpTo(input.companyId, input.to, {
      branchId: input.branchId,
    });
    return TrialBalanceService.build({ accounts, entries, from: input.from, to: input.to });
  }
}

/**
 * دفتر الخزينة for one drawer.
 *
 * The default account is the branch's own cash account, because that is the one a
 * cashier counts at the end of a shift; another account can be asked for by id.
 */
export class GetCashBook {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly entries: JournalEntryRepository,
  ) {}

  public async execute(input: {
    companyId: string;
    from: string;
    to: string;
    accountId?: string | null;
    branchId?: string | null;
  }): Promise<CashBook> {
    const accounts = await this.accounts.findByCompany(input.companyId);
    const chart = ChartOfAccounts.of(accounts);
    const account = input.accountId
      ? chart.requirePostable(input.accountId)
      : chart.requireRole('cash', input.branchId ?? null);
    const entries = await this.entries.findUpTo(input.companyId, input.to, {
      accountId: account.id,
    });
    return CashBookService.build({ account, entries, from: input.from, to: input.to });
  }
}

/** Spending by the category the owner named when paying. */
export class GetExpenseReport {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly categories: ExpenseCategoryRepository,
    private readonly entries: JournalEntryRepository,
  ) {}

  public async execute(input: { companyId: string; from: string; to: string }): Promise<ExpenseReport> {
    const accounts = await this.accounts.findByCompany(input.companyId);
    const categories = await this.categories.findByCompany(input.companyId);
    const entries = await this.entries.findUpTo(input.companyId, input.to);
    return ExpenseReportService.build({ accounts, categories, entries, from: input.from, to: input.to });
  }
}

/** The paper trail, newest first. */
export class ListVouchers {
  constructor(private readonly vouchers: VoucherRepository) {}

  public async execute(input: { companyId: string; filter?: VoucherFilter }): Promise<Voucher[]> {
    return this.vouchers.findByCompany(input.companyId, input.filter);
  }
}
