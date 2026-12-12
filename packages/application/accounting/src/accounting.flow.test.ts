/**
 * A shop's day, driven end to end through the accounting core.
 *
 * This is the test the feature was asked for: seed the chart, ring up a 150 sale
 * that a customer pays with 200, put money in and take money out through vouchers,
 * reverse one, and read the cash book and the trial balance back. Everything below
 * runs the real domain and application code; only the storage is in memory.
 */
import { describe, expect, it } from 'vitest';
import { ChartOfAccounts, type SalePostingInput } from '@packages/domain-accounting';
import {
  GetCashBook,
  GetExpenseReport,
  GetTrialBalance,
  IssuePaymentVoucher,
  IssueReceiptVoucher,
  PostSaleToLedger,
  ReverseVoucher,
  SeedChartOfAccounts,
} from './index';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
  InMemoryVoucherNumberAllocator,
  InMemoryVoucherRepository,
  fixedClock,
} from './accounting.test-support';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';

function wire() {
  const clock = fixedClock('2026-12-12T12:00:00.000Z');
  const accounts = new InMemoryAccountRepository();
  const categories = new InMemoryExpenseCategoryRepository();
  const entries = new InMemoryJournalEntryRepository();
  const vouchers = new InMemoryVoucherRepository();
  const numbers = new InMemoryVoucherNumberAllocator();

  return {
    accounts,
    categories,
    entries,
    vouchers,
    numbers,
    seed: new SeedChartOfAccounts(accounts, categories, null, clock),
    postSale: new PostSaleToLedger(accounts, entries, clock),
    receipt: new IssueReceiptVoucher(accounts, entries, vouchers, numbers, categories, null, clock),
    payment: new IssuePaymentVoucher(accounts, entries, vouchers, numbers, categories, null, clock),
    reverse: new ReverseVoucher(accounts, entries, vouchers, numbers, categories, null, clock),
    trialBalance: new GetTrialBalance(accounts, entries),
    cashBook: new GetCashBook(accounts, entries),
    expenses: new GetExpenseReport(accounts, categories, entries),
  };
}

function sale(overrides: Partial<SalePostingInput> = {}): SalePostingInput {
  return {
    companyId: COMPANY,
    branchId: BRANCH,
    orderId: 'order-1',
    clientTxnId: 'txn-1',
    invoiceNumber: 'INV-000001',
    occurredAt: '2026-12-12T10:00:00.000Z',
    subtotalPiasters: 15000,
    discountTotalPiasters: 0,
    taxTotalPiasters: 0,
    grandTotalPiasters: 15000,
    tenderedPiasters: 20000,
    changePiasters: 5000,
    costTotalPiasters: 9000,
    tenders: [{ tenderType: 'cash', amountPiasters: 20000 }],
    cashierId: 'cashier-1',
    ...overrides,
  };
}

const PERIOD = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T23:59:59.999Z' };

describe('a shop day on the accounting core', () => {
  it('puts 150 in the drawer for a 150 sale paid with 200, and never records the change', async () => {
    const app = wire();
    const seeded = await app.seed.execute({ companyId: COMPANY, branchId: BRANCH });
    const chart = ChartOfAccounts.of(await app.accounts.findByCompany(COMPANY));
    const cash = chart.requireRole('cash', BRANCH);
    expect(seeded.cashAccount.id).toBe(cash.id);

    const posted = await app.postSale.post(sale());
    expect(posted.posted).toBe(true);
    expect(posted.cashAppliedPiasters).toBe(15000);

    const book = await app.cashBook.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      from: PERIOD.from,
      to: PERIOD.to,
    });
    expect(book.accountCode).toBe('1111.1');
    expect(book.closingPiasters).toBe(15000);
    expect(book.lines).toHaveLength(1);
    expect(book.lines[0].inPiasters).toBe(15000);

    const entry = app.entries.rows[0];
    const money = entry.lines.map((line) => ({
      code: line.accountCode,
      debit: line.debitPiasters,
      credit: line.creditPiasters,
    }));
    // 200 was handed over and 50 went back: neither figure is in the book.
    expect(money.some((line) => line.debit === 20000)).toBe(false);
    expect(money.some((line) => line.credit === 5000)).toBe(false);
    expect(money).toContainEqual({ code: '1111.1', debit: 15000, credit: 0 });
    expect(money).toContainEqual({ code: '41', debit: 0, credit: 15000 });
    expect(money).toContainEqual({ code: '51', debit: 9000, credit: 0 });
    expect(money).toContainEqual({ code: '113', debit: 0, credit: 9000 });
  });

  it('does not post the same sale twice when the till retries', async () => {
    const app = wire();
    await app.seed.execute({ companyId: COMPANY, branchId: BRANCH });
    await app.postSale.post(sale());
    const second = await app.postSale.post(sale());
    expect(second.posted).toBe(false);
    expect(app.entries.rows).toHaveLength(1);
  });
});

describe('a day with vouchers', () => {
  it('moves money in and out, reverses one voucher, and still balances to the piaster', async () => {
    const app = wire();
    await app.seed.execute({ companyId: COMPANY, branchId: BRANCH, branchName: 'وسط البلد' });
    const chart = ChartOfAccounts.of(await app.accounts.findByCompany(COMPANY));
    const cash = chart.requireRole('cash', BRANCH);
    const capital = chart.requireRole('capital');
    const inventory = chart.requireRole('inventory');
    const suppliesCategory = app.categories.rows.find((category) => category.name === 'مستلزمات');
    if (!suppliesCategory) throw new Error('the seed should create a supplies category');

    // The owner puts money in, and the shop buys stock with it.
    const opening = await app.receipt.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      amountPiasters: 20000,
      partyName: 'المالك',
      description: 'رأس مال بداية',
      contraAccountId: capital.id,
      createdByUserId: 'owner-1',
      approvedByUserId: 'owner-1',
    });
    expect(opening.voucher.seriesNumber).toBe('RV-000001');
    expect(opening.voucher.status).toBe('posted');

    await app.payment.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      amountPiasters: 9000,
      partyName: 'مورد الألبان',
      description: 'بضاعة أول المدة',
      contraAccountId: inventory.id,
      createdByUserId: 'owner-1',
      approvedByUserId: 'owner-1',
    });

    await app.postSale.post(sale());

    const supplies = await app.payment.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      amountPiasters: 6000,
      partyName: 'مكتبة النور',
      description: 'أكياس وورق',
      expenseCategoryId: suppliesCategory.id,
      createdByUserId: 'cashier-1',
      approvedByUserId: 'owner-1',
    });
    expect(supplies.voucher.seriesNumber).toBe('PV-000002');
    expect(supplies.voucher.expenseCategoryId).toBe(suppliesCategory.id);
    expect(supplies.entry.lines[0].accountCode).toBe('521');
    expect(supplies.entry.lines[1].accountId).toBe(cash.id);

    // The wrong voucher is not edited: it is reversed, with a reason.
    const reversal = await app.reverse.execute({
      companyId: COMPANY,
      voucherId: supplies.voucher.id,
      reason: 'اتدفعت بالغلط على المستلزمات',
      reversedByUserId: 'owner-1',
    });
    expect(reversal.contra.kind).toBe('receipt');
    expect(reversal.contra.seriesNumber).toBe('RV-000002');
    expect(reversal.contra.reversesVoucherId).toBe(supplies.voucher.id);
    expect(reversal.original.status).toBe('reversed');
    expect(reversal.original.amountPiasters).toBe(6000);

    const again = app.vouchers.rows.find((voucher) => voucher.id === supplies.voucher.id);
    expect(again?.status).toBe('reversed');
    await expect(
      app.reverse.execute({
        companyId: COMPANY,
        voucherId: supplies.voucher.id,
        reason: 'مرة تانية',
        reversedByUserId: 'owner-1',
      }),
    ).rejects.toThrow(/already been reversed/);

    // A customer settles part of an old debt in cash.
    await app.receipt.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      amountPiasters: 5000,
      partyName: 'أحمد محمود',
      description: 'سداد جزء من الحساب',
      contraAccountId: chart.requireRole('receivable').id,
      createdByUserId: 'cashier-1',
      approvedByUserId: 'owner-1',
    });

    const book = await app.cashBook.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      from: PERIOD.from,
      to: PERIOD.to,
    });
    expect(book.openingPiasters).toBe(0);
    expect(book.totalInPiasters).toBe(20000 + 15000 + 6000 + 5000);
    expect(book.totalOutPiasters).toBe(9000 + 6000);
    expect(book.closingPiasters).toBe(31000);
    expect(book.lines.map((line) => line.runningPiasters)).toEqual([
      15000, 35000, 26000, 20000, 26000, 31000,
    ]);

    const trial = await app.trialBalance.execute({ companyId: COMPANY, ...PERIOD });
    expect(trial.balanced).toBe(true);
    expect(trial.totalDebitPiasters).toBe(70000);
    expect(trial.totalCreditPiasters).toBe(70000);
    expect(trial.totalClosingDebitPiasters).toBe(trial.totalClosingCreditPiasters);
    const closing = new Map(trial.rows.map((row) => [row.code, row.closingSignedPiasters]));
    expect(closing.get('1111.1')).toBe(31000);
    expect(closing.get('41')).toBe(-15000);
    expect(closing.get('31')).toBe(-20000);
    expect(closing.get('51')).toBe(9000);
    expect(closing.get('521')).toBe(0);

    const report = await app.expenses.execute({ companyId: COMPANY, ...PERIOD });
    expect(report.totalExpensePiasters).toBe(9000);
    const suppliesRow = report.rows.find((row) => row.code === '521');
    expect(suppliesRow?.debitPiasters).toBe(6000);
    expect(suppliesRow?.creditPiasters).toBe(6000);
    expect(suppliesRow?.netPiasters).toBe(0);

    // Printed so the numbers this test drove are readable in the run itself.
    console.log(
      [
        'cash book  ' + book.lines.map((line) => `${line.memo} ${line.inPiasters}-${line.outPiasters}=${line.runningPiasters}`).join(' | '),
        'closing    ' + book.closingPiasters,
        'trial      debits ' + trial.totalDebitPiasters + ' credits ' + trial.totalCreditPiasters + ' balanced ' + trial.balanced,
        'expenses   ' + report.rows.map((row) => `${row.code} ${row.netPiasters}`).join(', '),
      ].join('\n'),
    );
  });

  it('refuses a voucher with no approver, and one that names the same account twice', async () => {
    const app = wire();
    await app.seed.execute({ companyId: COMPANY, branchId: BRANCH });
    const chart = ChartOfAccounts.of(await app.accounts.findByCompany(COMPANY));
    const capital = chart.requireRole('capital');

    await expect(
      app.receipt.execute({
        companyId: COMPANY,
        branchId: BRANCH,
        amountPiasters: 1000,
        partyName: 'المالك',
        description: 'رأس مال',
        contraAccountId: capital.id,
        createdByUserId: 'owner-1',
        approvedByUserId: '  ',
      }),
    ).rejects.toThrow(/approved/);

    await expect(
      app.receipt.execute({
        companyId: COMPANY,
        branchId: BRANCH,
        amountPiasters: 1000,
        partyName: 'المالك',
        description: 'رأس مال',
        contraAccountId: capital.id,
        cashAccountId: capital.id,
        createdByUserId: 'owner-1',
        approvedByUserId: 'owner-1',
      }),
    ).rejects.toThrow(/two different accounts/);
  });

  it('refuses to post to a heading of the chart', async () => {
    const app = wire();
    await app.seed.execute({ companyId: COMPANY, branchId: BRANCH });
    const chart = ChartOfAccounts.of(await app.accounts.findByCompany(COMPANY));
    const heading = chart.findByCode('52');
    if (!heading) throw new Error('no operating expenses heading');

    await expect(
      app.payment.execute({
        companyId: COMPANY,
        branchId: BRANCH,
        amountPiasters: 1000,
        partyName: 'مكتبة النور',
        description: 'مستلزمات',
        contraAccountId: heading.id,
        createdByUserId: 'owner-1',
        approvedByUserId: 'owner-1',
      }),
    ).rejects.toThrow(/is a heading/);
  });
});
