import { describe, expect, it } from 'vitest';
import {
  Account,
  AccountingError,
  CashBookService,
  ChartOfAccounts,
  DEFAULT_CHART,
  ExpenseCategory,
  ExpenseReportService,
  JournalEntry,
  JournalLine,
  SalePosting,
  TrialBalanceService,
  VoucherPosting,
  branchCashCode,
  type SalePostingInput,
} from './index';

function seedChart(companyId = 'company-1'): ChartOfAccounts {
  const byCode = new Map<string, Account>();
  const accounts = DEFAULT_CHART.map((definition) => {
    const account = Account.create({
      companyId,
      code: definition.code,
      name: definition.name,
      nameEn: definition.nameEn,
      type: definition.type,
      parentId: definition.parentCode ? (byCode.get(definition.parentCode)?.id ?? null) : null,
      role: definition.role,
      isSystem: definition.role !== null,
    });
    byCode.set(definition.code, account);
    return account;
  });
  const cashParent = byCode.get('1111');
  if (!cashParent) throw new Error('seed chart has no cash parent');
  accounts.push(
    Account.create({
      companyId,
      code: branchCashCode(1),
      name: 'خزينة الفرع الرئيسي',
      type: 'asset',
      parentId: cashParent.id,
      role: 'cash',
      branchId: 'branch-1',
      isSystem: true,
    }),
    Account.create({
      companyId,
      code: branchCashCode(2),
      name: 'خزينة الفرع الثاني',
      type: 'asset',
      parentId: cashParent.id,
      role: 'cash',
      branchId: 'branch-2',
      isSystem: true,
    }),
  );
  return ChartOfAccounts.of(accounts);
}

function sale(overrides: Partial<SalePostingInput> = {}): SalePostingInput {
  return {
    companyId: 'company-1',
    branchId: 'branch-1',
    orderId: 'order-1',
    clientTxnId: 'txn-1',
    invoiceNumber: 'INV-000001',
    occurredAt: '2026-12-12T12:00:00.000Z',
    subtotalPiasters: 15000,
    discountTotalPiasters: 0,
    taxTotalPiasters: 0,
    grandTotalPiasters: 15000,
    tenderedPiasters: 20000,
    changePiasters: 5000,
    costTotalPiasters: 0,
    tenders: [{ tenderType: 'cash', amountPiasters: 20000 }],
    cashierId: 'cashier-1',
    ...overrides,
  };
}

describe('the chart of accounts', () => {
  it('refuses two accounts with the same code', () => {
    const chart = seedChart();
    const duplicate = Account.create({
      companyId: 'company-1',
      code: '521',
      name: 'مستلزمات مكررة',
      type: 'expense',
    });
    expect(() => chart.add(duplicate)).toThrow(AccountingError);
  });

  it('refuses a child whose type differs from its parent', () => {
    const chart = seedChart();
    const wrong = Account.create({
      companyId: 'company-1',
      code: '529',
      name: 'إيراد تحت مصروف',
      type: 'revenue',
      parentId: chart.findByCode('52')?.id ?? null,
    });
    expect(() => chart.add(wrong)).toThrow(/carries its parent's type/);
  });

  it('posts only to leaves, never to a heading', () => {
    const chart = seedChart();
    const heading = chart.findByCode('52');
    expect(heading).not.toBeNull();
    expect(chart.isPostable(heading?.id ?? '')).toBe(false);
    expect(() => chart.requirePostable(heading?.id ?? '')).toThrow(/is a heading/);
    const leaf = chart.findByCode('521');
    expect(chart.isPostable(leaf?.id ?? '')).toBe(true);
  });

  it('finds a drawer by branch, so two tills never share one', () => {
    const chart = seedChart();
    const first = chart.findByRole('cash', 'branch-1');
    const second = chart.findByRole('cash', 'branch-2');
    expect(first?.code).toBe('1111.1');
    expect(second?.code).toBe('1111.2');
    expect(first?.id).not.toBe(second?.id);
    expect(chart.findByRole('cash', 'branch-3')).toBeNull();
  });
});

describe('a journal entry', () => {
  const chart = seedChart();

  it('is refused when it does not balance, and the refusal names the difference', () => {
    const cash = chart.requireRole('cash', 'branch-1');
    const revenue = chart.requireRole('revenue_sales');
    expect(() =>
      JournalEntry.post({
        companyId: 'company-1',
        entryNumber: 'JE-000001',
        occurredAt: '2026-12-12T12:00:00.000Z',
        memo: 'بيع',
        sourceType: 'sale',
        sourceId: 'order-1',
        lines: [
          JournalLine.debit({ accountId: cash.id, accountCode: cash.code, amountPiasters: 15000 }),
          JournalLine.credit({ accountId: revenue.id, accountCode: revenue.code, amountPiasters: 14000 }),
        ],
      }),
    ).toThrow(/1000 piasters/);
  });

  it('refuses a line that carries both sides at once', () => {
    expect(() =>
      JournalLine.create({
        accountId: 'a',
        accountCode: '1111.1',
        debitPiasters: 100,
        creditPiasters: 100,
      }),
    ).toThrow(/exactly one side/);
  });

  it('refuses a fractional amount, because amounts are piasters', () => {
    expect(() =>
      JournalLine.create({ accountId: 'a', accountCode: '1111.1', debitPiasters: 100.5 }),
    ).toThrow(/whole number of piasters/);
  });

  it('is reversed by an opposite entry that names it, never by an edit', () => {
    const cash = chart.requireRole('cash', 'branch-1');
    const revenue = chart.requireRole('revenue_sales');
    const original = JournalEntry.post({
      companyId: 'company-1',
      entryNumber: 'JE-000001',
      occurredAt: '2026-12-12T12:00:00.000Z',
      memo: 'بيع',
      sourceType: 'sale',
      sourceId: 'order-1',
      lines: [
        JournalLine.debit({ accountId: cash.id, accountCode: cash.code, amountPiasters: 15000 }),
        JournalLine.credit({ accountId: revenue.id, accountCode: revenue.code, amountPiasters: 15000 }),
      ],
    });

    const reversal = JournalEntry.reversalOf(original, {
      entryNumber: 'JE-000002',
      reason: 'العميل رجع البضاعة',
    });

    expect(reversal.reversesEntryId).toBe(original.id);
    expect(reversal.lines.map((line) => [line.accountCode, line.debitPiasters, line.creditPiasters])).toEqual([
      [cash.code, 0, 15000],
      [revenue.code, 15000, 0],
    ]);
    expect(reversal.totalDebits).toBe(reversal.totalCredits);

    original.markReversedBy(reversal.id);
    expect(original.reversedByEntryId).toBe(reversal.id);
    expect(() => JournalEntry.reversalOf(original, { entryNumber: 'JE-000003', reason: 'مرة تانية' })).toThrow(
      /already been reversed/,
    );
  });

  it('refuses a reversal with no reason', () => {
    const cash = chart.requireRole('cash', 'branch-1');
    const revenue = chart.requireRole('revenue_sales');
    const original = JournalEntry.post({
      companyId: 'company-1',
      entryNumber: 'JE-000001',
      occurredAt: '2026-12-12T12:00:00.000Z',
      memo: 'بيع',
      sourceType: 'sale',
      sourceId: 'order-1',
      lines: [
        JournalLine.debit({ accountId: cash.id, accountCode: cash.code, amountPiasters: 100 }),
        JournalLine.credit({ accountId: revenue.id, accountCode: revenue.code, amountPiasters: 100 }),
      ],
    });
    expect(() => JournalEntry.reversalOf(original, { entryNumber: 'JE-000002', reason: '   ' })).toThrow(
      /needs a reason/,
    );
  });
});

describe('posting a sale', () => {
  const chart = seedChart();

  it('puts 150 in the drawer when the customer hands over 200, and records no change line', () => {
    const input = sale();
    expect(SalePosting.cashAppliedPiasters(input)).toBe(15000);

    const lines = SalePosting.lines(input, chart);
    expect(lines).toHaveLength(2);
    const [cashLine, revenueLine] = lines;
    expect(cashLine.accountCode).toBe('1111.1');
    expect(cashLine.debitPiasters).toBe(15000);
    expect(revenueLine.accountCode).toBe('41');
    expect(revenueLine.creditPiasters).toBe(15000);
    expect(lines.some((line) => line.debitPiasters === 20000)).toBe(false);
    expect(lines.some((line) => line.creditPiasters === 5000)).toBe(false);
  });

  it('separates the tax and the revenue on a taxed sale', () => {
    const lines = SalePosting.lines(
      sale({ subtotalPiasters: 15000, taxTotalPiasters: 2100, grandTotalPiasters: 17100, tenderedPiasters: 20000, changePiasters: 2900 }),
      chart,
    );
    const byCode = new Map(lines.map((line) => [line.accountCode, line]));
    expect(byCode.get('1111.1')?.debitPiasters).toBe(17100);
    expect(byCode.get('41')?.creditPiasters).toBe(15000);
    expect(byCode.get('212')?.creditPiasters).toBe(2100);
  });

  it('sends a card tender to the bank and cash to the drawer in one sale', () => {
    const lines = SalePosting.lines(
      sale({
        grandTotalPiasters: 15000,
        tenderedPiasters: 15000,
        changePiasters: 0,
        tenders: [
          { tenderType: 'cash', amountPiasters: 5000 },
          { tenderType: 'card', amountPiasters: 10000 },
        ],
      }),
      chart,
    );
    const byCode = new Map(lines.map((line) => [line.accountCode, line.debitPiasters]));
    expect(byCode.get('1111.1')).toBe(5000);
    expect(byCode.get('1112')).toBe(10000);
  });

  it('refuses a sale whose tenders do not settle its total', () => {
    expect(() =>
      SalePosting.lines(
        sale({ tenderedPiasters: 15000, changePiasters: 0, tenders: [{ tenderType: 'cash', amountPiasters: 15000 }], grandTotalPiasters: 16000 }),
        chart,
      ),
    ).toThrow(/disagree/);
  });

  it('books the cost of the goods against inventory, so profit is gross profit', () => {
    const lines = SalePosting.lines(sale({ costTotalPiasters: 9000 }), chart);
    const byCode = new Map(lines.map((line) => [line.accountCode, line]));
    expect(byCode.get('51')?.debitPiasters).toBe(9000);
    expect(byCode.get('113')?.creditPiasters).toBe(9000);
    const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    expect(debits).toBe(credits);
  });
});

describe('a voucher', () => {
  const chart = seedChart();

  it('posts a receipt as cash in and a payment as cash out', () => {
    const cash = chart.requireRole('cash', 'branch-1');
    const receivable = chart.requireRole('receivable');
    const supplies = chart.findByCode('521');
    if (!supplies) throw new Error('no supplies account');

    const receipt = VoucherPosting.lines(
      {
        kind: 'receipt',
        amountPiasters: 50000,
        cashAccountId: cash.id,
        contraAccountId: receivable.id,
        partyName: 'أحمد',
        description: 'سداد جزء من الحساب',
      },
      chart,
    );
    expect(receipt[0].accountId).toBe(cash.id);
    expect(receipt[0].debitPiasters).toBe(50000);
    expect(receipt[1].accountId).toBe(receivable.id);
    expect(receipt[1].creditPiasters).toBe(50000);

    const payment = VoucherPosting.lines(
      {
        kind: 'payment',
        amountPiasters: 12000,
        cashAccountId: cash.id,
        contraAccountId: supplies.id,
        partyName: 'مورد المستلزمات',
        description: 'أكياس',
      },
      chart,
    );
    expect(payment[0].accountId).toBe(supplies.id);
    expect(payment[0].debitPiasters).toBe(12000);
    expect(payment[1].accountId).toBe(cash.id);
    expect(payment[1].creditPiasters).toBe(12000);
  });
});

describe('the reports', () => {
  const chart = seedChart();
  const cash = chart.requireRole('cash', 'branch-1');
  const revenue = chart.requireRole('revenue_sales');
  const supplies = chart.findByCode('521');
  const advances = chart.findByCode('114');
  if (!supplies || !advances) throw new Error('seed chart is missing a category account');

  const entries = [
    JournalEntry.post({
      companyId: 'company-1',
      entryNumber: 'JE-000001',
      occurredAt: '2026-12-01T09:00:00.000Z',
      memo: 'بيع',
      sourceType: 'sale',
      sourceId: 'order-1',
      lines: [
        JournalLine.debit({ accountId: cash.id, accountCode: cash.code, amountPiasters: 15000 }),
        JournalLine.credit({ accountId: revenue.id, accountCode: revenue.code, amountPiasters: 15000 }),
      ],
    }),
    JournalEntry.post({
      companyId: 'company-1',
      entryNumber: 'JE-000002',
      occurredAt: '2026-12-02T09:00:00.000Z',
      memo: 'سند صرف مستلزمات',
      sourceType: 'payment_voucher',
      sourceId: 'voucher-1',
      lines: [
        JournalLine.debit({ accountId: supplies.id, accountCode: supplies.code, amountPiasters: 4000 }),
        JournalLine.credit({ accountId: cash.id, accountCode: cash.code, amountPiasters: 4000 }),
      ],
    }),
    JournalEntry.post({
      companyId: 'company-1',
      entryNumber: 'JE-000003',
      occurredAt: '2026-12-03T09:00:00.000Z',
      memo: 'سند صرف سلفة',
      sourceType: 'payment_voucher',
      sourceId: 'voucher-2',
      lines: [
        JournalLine.debit({ accountId: advances.id, accountCode: advances.code, amountPiasters: 2000 }),
        JournalLine.credit({ accountId: cash.id, accountCode: cash.code, amountPiasters: 2000 }),
      ],
    }),
  ];

  it('balances the trial balance to the piaster', () => {
    const report = TrialBalanceService.build({
      accounts: chart.accounts,
      entries,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
    });
    expect(report.balanced).toBe(true);
    expect(report.totalDebitPiasters).toBe(report.totalCreditPiasters);
    expect(report.totalDebitPiasters).toBe(21000);
    expect(report.totalClosingDebitPiasters).toBe(report.totalClosingCreditPiasters);
    const cashRow = report.rows.find((row) => row.accountId === cash.id);
    expect(cashRow?.closingSignedPiasters).toBe(9000);
  });

  it('carries the drawer forward and shows the balance after each movement', () => {
    const book = CashBookService.build({
      account: cash,
      entries,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
    });
    expect(book.openingPiasters).toBe(0);
    expect(book.totalInPiasters).toBe(15000);
    expect(book.totalOutPiasters).toBe(6000);
    expect(book.closingPiasters).toBe(9000);
    expect(book.lines.map((line) => line.runningPiasters)).toEqual([15000, 11000, 9000]);
  });

  it('splits spending from advances, so an advance is not counted as a cost', () => {
    const report = ExpenseReportService.build({
      accounts: chart.accounts,
      categories: [
        ExpenseCategory.create({
          companyId: 'company-1',
          name: 'مستلزمات',
          accountId: supplies.id,
        }),
      ],
      entries,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
    });
    expect(report.totalExpensePiasters).toBe(4000);
    expect(report.totalAdvancePiasters).toBe(2000);
  });
});
