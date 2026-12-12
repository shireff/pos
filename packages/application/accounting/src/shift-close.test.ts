/**
 * A shift that closes with the drawer short.
 *
 * The float leaves the safe, a cash sale comes in, and the cashier counts less than
 * the books say should be there. This drives the real domain lines and the real
 * posting use case through that day and reads the trial balance back, because the
 * question the owner asks is not "did it post" but "where did the difference go".
 */
import { describe, expect, it } from 'vitest';
import {
  ChartOfAccounts,
  ShiftCashTransfer,
  ShiftCashVariance,
  type SalePostingInput,
} from '@packages/domain-accounting';
import { PostLedgerEntry, PostSaleToLedger, SeedChartOfAccounts, GetTrialBalance } from './index';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
  fixedClock,
} from './accounting.test-support';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';
const SHIFT = 'shift-1';

function wire() {
  const clock = fixedClock('2026-12-12T12:00:00.000Z');
  const accounts = new InMemoryAccountRepository();
  const categories = new InMemoryExpenseCategoryRepository();
  const entries = new InMemoryJournalEntryRepository();
  return {
    accounts,
    entries,
    seed: new SeedChartOfAccounts(accounts, categories, null, clock),
    post: new PostLedgerEntry(entries, clock),
    postSale: new PostSaleToLedger(accounts, entries, clock),
    trialBalance: new GetTrialBalance(accounts, entries),
  };
}

function sale(overrides: Partial<SalePostingInput> = {}): SalePostingInput {
  return {
    companyId: COMPANY,
    branchId: BRANCH,
    orderId: 'order-1',
    clientTxnId: 'txn-1',
    invoiceNumber: 'INV-1',
    occurredAt: '2026-12-12T12:10:00.000Z',
    subtotalPiasters: 20000,
    discountTotalPiasters: 0,
    taxTotalPiasters: 0,
    grandTotalPiasters: 20000,
    tenderedPiasters: 20000,
    changePiasters: 0,
    costTotalPiasters: 0,
    tenders: [{ tenderType: 'cash', amountPiasters: 20000 }],
    cashierId: 'cashier-1',
    ...overrides,
  };
}

describe('a shift whose drawer does not count to the books', () => {
  it('leaves the drawer at zero and puts the shortfall on فروق الخزينة', async () => {
    const w = wire();
    const { chart } = await w.seed.execute({ companyId: COMPANY, branchId: BRANCH, branchName: 'الفرع' });
    const full = ChartOfAccounts.of(await w.accounts.findByCompany(COMPANY));

    // 1. The float leaves the safe into the branch drawer: 500.00.
    await w.post.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      sourceType: 'shift_open',
      sourceId: `shift-open:${SHIFT}`,
      occurredAt: '2026-12-12T08:00:00.000Z',
      memo: 'عهدة افتتاح',
      lines: ShiftCashTransfer.openLines({ branchId: BRANCH, amountPiasters: 50000, shiftId: SHIFT }, full),
    });

    // 2. A cash sale of 200.00 rings up.
    await w.postSale.post(sale());

    // 3. The cashier counts 680.00 where the books say 700.00: 20.00 short.
    const counted = 68000;
    const expected = 70000;
    await w.post.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      sourceType: 'shift_close',
      sourceId: `shift-close:${SHIFT}`,
      occurredAt: '2026-12-12T20:00:00.000Z',
      memo: 'إغلاق وردية',
      lines: ShiftCashTransfer.closeLines({ branchId: BRANCH, amountPiasters: counted, shiftId: SHIFT }, full),
    });
    await w.post.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      sourceType: 'shift_variance',
      sourceId: `shift-variance:${SHIFT}`,
      occurredAt: '2026-12-12T20:00:00.000Z',
      memo: 'فرق خزينة',
      lines: ShiftCashVariance.lines(
        { branchId: BRANCH, shiftId: SHIFT, expectedPiasters: expected, countedPiasters: counted },
        full,
      ),
    });

    const balance = await w.trialBalance.execute({
      companyId: COMPANY,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.000Z',
    });
    const byRole = (role: string) => {
      const account = full.requireRole(role as never, role === 'cash' ? BRANCH : null);
      const row = balance.rows.find((a) => a.accountId === account.id);
      return row ? row.closingSignedPiasters : 0;
    };

    const numbers = {
      drawer: byRole('cash'),
      safe: byRole('safe'),
      variance: byRole('cash_variance'),
      revenue: byRole('revenue_sales'),
    };
    console.log('TRIAL BALANCE', JSON.stringify(numbers));

    // The drawer ends the shift empty: the float went back, the sale was banked,
    // and the 20.00 that was missing is no longer sitting in the drawer account.
    expect(numbers.drawer).toBe(0);
    // The safe took the counted cash back: its float, plus the day's takings, less
    // the 20.00 that was not there. 500 out at opening, 680 back at closing.
    expect(numbers.safe).toBe(18000);
    // The shortfall is a named expense, not a number that vanished.
    expect(numbers.variance).toBe(2000);
    // And the sale is revenue, untouched by the difference.
    expect(numbers.revenue).toBe(-20000);
    expect(chart.requireRole('cash', BRANCH).code).toBe('1111.1');
    // And the books still balance: nothing was posted into thin air.
    expect(numbers.drawer + numbers.safe + numbers.variance + numbers.revenue).toBe(0);
  });

  it('books an overage the other way, and nothing at all when it counts exactly', async () => {
    const w = wire();
    await w.seed.execute({ companyId: COMPANY, branchId: BRANCH, branchName: 'الفرع' });
    const full = ChartOfAccounts.of(await w.accounts.findByCompany(COMPANY));
    const varianceAccount = full.requireRole('cash_variance');

    const over = ShiftCashVariance.lines(
      { branchId: BRANCH, shiftId: SHIFT, expectedPiasters: 70000, countedPiasters: 70500 },
      full,
    );
    expect(over.map((l) => [l.accountId === varianceAccount.id ? 'variance' : 'drawer', l.debitPiasters, l.creditPiasters])).toEqual([
      ['drawer', 500, 0],
      ['variance', 0, 500],
    ]);

    expect(
      ShiftCashVariance.lines(
        { branchId: BRANCH, shiftId: SHIFT, expectedPiasters: 70000, countedPiasters: 70000 },
        full,
      ),
    ).toEqual([]);
  });
});
