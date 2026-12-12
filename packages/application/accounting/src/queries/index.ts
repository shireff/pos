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

export interface ShiftCashLine {
  label: 'opening_float' | 'cash_sales' | 'receipt_vouchers' | 'payment_vouchers' | 'refunds';
  piasters: number;
}

export interface ShiftCashPosition {
  branchId: string;
  accountId: string;
  accountCode: string;
  from: string;
  to: string;
  /** The float the shift opened with, as the cashier declared it. */
  openingFloatPiasters: number;
  cashSalesPiasters: number;
  receiptVoucherPiasters: number;
  paymentVoucherPiasters: number;
  refundPiasters: number;
  /** float + cash sales + receipt vouchers - payment vouchers - refunds. */
  expectedPiasters: number;
  /** What the ledger itself says the drawer holds at `to`, to check the arithmetic against. */
  ledgerClosingPiasters: number;
  lines: ShiftCashLine[];
}

/**
 * What the drawer should hold at the end of a shift.
 *
 * The voucher totals are their own lines rather than folded into "other": a
 * cashier counting the drawer has to be able to see the sixty pounds they paid a
 * supplier as a line they recognise, not as a difference they have to explain.
 *
 * Expected cash is opening float plus cash sales plus receipt vouchers, less
 * payment vouchers and refunds. It is computed from the ledger, so it agrees with
 * the cash book by construction instead of by a second calculation that has to be
 * kept in step.
 */
export class GetShiftCashPosition {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly entries: JournalEntryRepository,
  ) {}

  public async execute(input: {
    companyId: string;
    branchId: string;
    from: string;
    to: string;
    openingFloatPiasters: number;
  }): Promise<ShiftCashPosition> {
    const accounts = await this.accounts.findByCompany(input.companyId);
    const chart = ChartOfAccounts.of(accounts);
    const cash = chart.requireRole('cash', input.branchId);
    const entries = await this.entries.findUpTo(input.companyId, input.to, { accountId: cash.id });
    const book = CashBookService.build({ account: cash, entries, from: input.from, to: input.to });

    let cashSalesPiasters = 0;
    let receiptVoucherPiasters = 0;
    let paymentVoucherPiasters = 0;
    let refundPiasters = 0;
    for (const line of book.lines) {
      if (line.sourceType === 'sale') cashSalesPiasters += line.inPiasters - line.outPiasters;
      else if (line.sourceType === 'receipt_voucher') receiptVoucherPiasters += line.inPiasters;
      else if (line.sourceType === 'payment_voucher') paymentVoucherPiasters += line.outPiasters;
      else if (line.sourceType === 'sale_reversal') refundPiasters += line.outPiasters;
    }

    const expectedPiasters =
      input.openingFloatPiasters +
      cashSalesPiasters +
      receiptVoucherPiasters -
      paymentVoucherPiasters -
      refundPiasters;

    return {
      branchId: input.branchId,
      accountId: cash.id,
      accountCode: cash.code,
      from: input.from,
      to: input.to,
      openingFloatPiasters: input.openingFloatPiasters,
      cashSalesPiasters,
      receiptVoucherPiasters,
      paymentVoucherPiasters,
      refundPiasters,
      expectedPiasters,
      ledgerClosingPiasters: book.closingPiasters,
      lines: [
        { label: 'opening_float', piasters: input.openingFloatPiasters },
        { label: 'cash_sales', piasters: cashSalesPiasters },
        { label: 'receipt_vouchers', piasters: receiptVoucherPiasters },
        { label: 'payment_vouchers', piasters: -paymentVoucherPiasters },
        { label: 'refunds', piasters: -refundPiasters },
      ],
    };
  }
}
