/**
 * A payment voucher for money that is not an expense.
 *
 * Rent paid three months ahead, and a deposit paid to a landlord or a utility, are
 * assets: 116 مصروفات مدفوعة مقدماً and 117 أمانات مدفوعة. This is the route to
 * those two accounts from the voucher form, and the reason a shopkeeper never has
 * to say "chart of accounts" to use them.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { IssuePaymentVoucher, IssueReceiptVoucher, SeedChartOfAccounts } from './index';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
  InMemoryVoucherNumberAllocator,
  InMemoryVoucherRepository,
} from './accounting.test-support';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';

async function books(): Promise<{
  accounts: InMemoryAccountRepository;
  entries: InMemoryJournalEntryRepository;
  categories: InMemoryExpenseCategoryRepository;
  numbers: InMemoryVoucherNumberAllocator;
  vouchers: InMemoryVoucherRepository;
}> {
  const accounts = new InMemoryAccountRepository();
  const categories = new InMemoryExpenseCategoryRepository();
  await new SeedChartOfAccounts(accounts, categories).execute({
    companyId: COMPANY,
    branchId: BRANCH,
    branchName: 'الفرع',
  });
  return {
    accounts,
    categories,
    entries: new InMemoryJournalEntryRepository(),
    numbers: new InMemoryVoucherNumberAllocator(),
    vouchers: new InMemoryVoucherRepository(),
  };
}

function lines(entry: {
  lines: readonly { accountCode: string; debitPiasters: number; creditPiasters: number }[];
}): string[] {
  return entry.lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
}

describe('a payment that is not an expense', () => {
  let deps: Awaited<ReturnType<typeof books>>;

  beforeEach(async () => {
    deps = await books();
  });

  it('sends rent paid ahead to 116 and out of the drawer', async () => {
    const voucher = new IssuePaymentVoucher(
      deps.accounts,
      deps.entries,
      deps.vouchers,
      deps.numbers,
      deps.categories,
    );

    const issued = await voucher.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      amountPiasters: 12000,
      partyName: 'صاحب العقار',
      description: 'إيجار ثلاثة شهور مقدماً',
      purpose: 'prepaid_expense',
      createdByUserId: 'user-1',
      approvedByUserId: 'manager-1',
    });

    const posted = lines(issued.entry);
    expect(posted).toHaveLength(2);
    expect(posted[0]).toMatch(/^116 12000\/0$/);
    expect(posted[1]).toMatch(/^1111\.1 0\/12000$/);
  });

  it('sends a deposit paid to 117 and out of the drawer', async () => {
    const voucher = new IssuePaymentVoucher(
      deps.accounts,
      deps.entries,
      deps.vouchers,
      deps.numbers,
      deps.categories,
    );

    const issued = await voucher.execute({
      companyId: COMPANY,
      branchId: BRANCH,
      amountPiasters: 3000,
      partyName: 'شركة المياه',
      description: 'تأمين عداد',
      purpose: 'deposit_paid',
      createdByUserId: 'user-1',
      approvedByUserId: 'manager-1',
    });

    const posted = lines(issued.entry);
    expect(posted[0]).toMatch(/^117 3000\/0$/);
    expect(posted[1]).toMatch(/^1111\.1 0\/3000$/);
  });

  it('refuses a payment that is both an expense and a prepayment', async () => {
    const voucher = new IssuePaymentVoucher(
      deps.accounts,
      deps.entries,
      deps.vouchers,
      deps.numbers,
      deps.categories,
    );
    const category = (await deps.categories.findByCompany(COMPANY))[0];

    await expect(
      voucher.execute({
        companyId: COMPANY,
        branchId: BRANCH,
        amountPiasters: 5000,
        partyName: 'مكتبة النور',
        description: 'أكياس',
        purpose: 'prepaid_expense',
        expenseCategoryId: category.id,
        createdByUserId: 'user-1',
        approvedByUserId: 'manager-1',
      }),
    ).rejects.toThrow(/either an expense or a prepayment/);
    expect(deps.entries.rows).toHaveLength(0);
  });

  it('does not let a receipt voucher use a payment purpose', async () => {
    const receipt = new IssueReceiptVoucher(
      deps.accounts,
      deps.entries,
      deps.vouchers,
      deps.numbers,
      deps.categories,
    );

    await expect(
      receipt.execute({
        companyId: COMPANY,
        branchId: BRANCH,
        amountPiasters: 5000,
        partyName: 'أحمد',
        description: 'دفعة',
        purpose: 'deposit_paid',
        createdByUserId: 'user-1',
        approvedByUserId: 'manager-1',
      }),
    ).rejects.toThrow(/where the money came from/);
    expect(deps.entries.rows).toHaveLength(0);
  });
});
