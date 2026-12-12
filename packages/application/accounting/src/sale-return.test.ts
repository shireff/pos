/**
 * A sale, one line back, and the drawer counted short.
 *
 * The whole story the owner asked for, at the level the numbers live: the float
 * leaves the safe, a sale rings up with the cost the sale recorded, one line comes
 * back at that same cost, and the drawer closes short. The real domain lines and the
 * real posting use case do the work; only the storage is in memory.
 */
import { describe, expect, it } from 'vitest';
import {
  ChartOfAccounts,
  SaleReturnPosting,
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
    taxTotalPiasters: 2800,
    grandTotalPiasters: 22800,
    tenderedPiasters: 22800,
    changePiasters: 0,
    costTotalPiasters: 12000,
    tenders: [{ tenderType: 'cash', amountPiasters: 22800 }],
    cashierId: 'cashier-1',
    ...overrides,
  };
}

describe('a sale, a return, and a drawer that closes short', () => {
  it('posts the float, the sale, the return and the shortfall, and balances', async () => {
    const w = wire();
    await w.seed.execute({ companyId: COMPANY, branchId: BRANCH, branchName: 'الفرع' });
    const chart = ChartOfAccounts.of(await w.accounts.findByCompany(COMPANY));

    // 1. Float 500.00 out of the safe.
    await w.post.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      sourceType: 'shift_open',
      sourceId: `shift-open:${SHIFT}`,
      occurredAt: '2026-12-12T08:00:00.000Z',
      memo: 'عهدة افتتاح',
      lines: ShiftCashTransfer.openLines({ branchId: BRANCH, amountPiasters: 50000, shiftId: SHIFT }, chart),
    });

    // 2. A 228.00 sale, of which 200.00 goods, 28.00 tax, costing the shop 120.00.
    await w.postSale.post(sale());

    // 3. One line comes back: 114.00 refunded, half the sale, at the recorded cost.
    const refund = 11400;
    const tax = Math.round((refund * 2800) / 22800);
    await w.post.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      sourceType: 'sale_return',
      sourceId: 'sale-return:return-1',
      occurredAt: '2026-12-12T14:00:00.000Z',
      memo: 'مرتجع INV-1',
      lines: SaleReturnPosting.lines(
        {
          branchId: BRANCH,
          returnId: 'return-1',
          originalOrderId: 'order-1',
          netPiasters: refund - tax,
          taxPiasters: tax,
          refundPiasters: refund,
          costPiasters: 6000,
          refundMethod: 'cash',
          reference: 'INV-1',
        },
        chart,
      ),
    });

    // 4. The drawer should hold 500.00 + 228.00 - 114.00 = 614.00, and counts 604.00.
    const expected = 61400;
    const counted = 60400;
    await w.post.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      sourceType: 'shift_close',
      sourceId: `shift-close:${SHIFT}`,
      occurredAt: '2026-12-12T20:00:00.000Z',
      memo: 'إغلاق وردية',
      lines: ShiftCashTransfer.closeLines({ branchId: BRANCH, amountPiasters: counted, shiftId: SHIFT }, chart),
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
        chart,
      ),
    });

    const balance = await w.trialBalance.execute({
      companyId: COMPANY,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.000Z',
    });
    const signed = (role: string) => {
      const account = chart.requireRole(role as never, role === 'cash' ? BRANCH : null);
      const row = balance.rows.find((candidate) => candidate.accountId === account.id);
      return row ? row.closingSignedPiasters : 0;
    };

    const numbers = {
      drawer: signed('cash'),
      safe: signed('safe'),
      variance: signed('cash_variance'),
      revenue: signed('revenue_sales'),
      returns: signed('sales_returns'),
      cogs: signed('cogs'),
      inventory: signed('inventory'),
      vat: signed('vat_output'),
    };
    console.log('TRIAL BALANCE', JSON.stringify(numbers));

    // The drawer ends empty, whatever it counted: the float went back and the
    // difference is a named line.
    expect(numbers.drawer).toBe(0);
    expect(numbers.variance).toBe(1000);
    // The sale and the return are both on the revenue side, the return as a contra.
    expect(numbers.revenue).toBe(-20000);
    expect(numbers.returns).toBe(10000);
    // The goods came back at the cost the sale recorded, not today's cost.
    expect(numbers.cogs).toBe(6000);
    // The sale took 120.00 of stock out, the return put 60.00 of it back.
    expect(numbers.inventory).toBe(-6000);
    // Every line of the books together is still zero.
    const total = Object.values(numbers).reduce((sum, value) => sum + value, 0);
    expect(total).toBe(0);
  });
});
