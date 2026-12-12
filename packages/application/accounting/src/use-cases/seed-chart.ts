import {
  Account,
  ChartOfAccounts,
  DEFAULT_CHART,
  DEFAULT_EXPENSE_CATEGORIES,
  ExpenseCategory,
  branchCashCode,
} from '@packages/domain-accounting';
import type {
  AccountRepository,
  AccountingAuditPort,
  AccountingClock,
  ExpenseCategoryRepository,
} from '../ports';
import { SYSTEM_CLOCK } from '../ports';

export interface SeedChartInput {
  companyId: string;
  /** The branch whose drawer this seed has to create. */
  branchId: string;
  branchName?: string | null;
  actorUserId?: string | null;
}

export interface SeedChartResult {
  chart: ChartOfAccounts;
  cashAccount: Account;
  createdAccounts: number;
  createdCategories: number;
}

/**
 * Puts the starting chart in place for a company and its branch.
 *
 * Idempotent by design: a shop that runs it twice gets the accounts it is missing
 * and nothing twice, because a chart is set up once and then extended by hand.
 * The branch's drawer is created here rather than in the default list, because a
 * drawer belongs to a branch and the chart belongs to the company.
 */
export class SeedChartOfAccounts {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly categories: ExpenseCategoryRepository,
    private readonly audit: AccountingAuditPort | null = null,
    private readonly clock: AccountingClock = SYSTEM_CLOCK,
  ) {}

  public async execute(input: SeedChartInput): Promise<SeedChartResult> {
    const existing = await this.accounts.findByCompany(input.companyId);
    const byCode = new Map(existing.map((account) => [account.code, account]));
    const now = this.clock.now();
    let createdAccounts = 0;

    // The definitions are in tree order, so a parent always exists before the
    // child that names it.
    for (const definition of DEFAULT_CHART) {
      if (byCode.has(definition.code)) continue;
      const parent = definition.parentCode ? byCode.get(definition.parentCode) : null;
      const account = Account.create({
        companyId: input.companyId,
        code: definition.code,
        name: definition.name,
        nameEn: definition.nameEn,
        type: definition.type,
        parentId: parent?.id ?? null,
        role: definition.role,
        isSystem: definition.role !== null,
        now,
      });
      await this.accounts.save(account);
      byCode.set(account.code, account);
      createdAccounts += 1;
    }

    const cashParent = byCode.get('1111');
    if (!cashParent) {
      throw new Error('The default chart has no cash heading; the seed list is inconsistent.');
    }

    let cashAccount = existing.find(
      (account) => account.role === 'cash' && account.branchId === input.branchId,
    );
    if (!cashAccount) {
      const branchCount = [...byCode.values()].filter((account) => account.role === 'cash').length;
      cashAccount = Account.create({
        companyId: input.companyId,
        code: branchCashCode(branchCount + 1),
        name: input.branchName?.trim()
          ? `خزينة ${input.branchName.trim()}`
          : `خزينة الفرع ${branchCount + 1}`,
        nameEn: input.branchName?.trim() ? `Cash - ${input.branchName.trim()}` : null,
        type: 'asset',
        parentId: cashParent.id,
        role: 'cash',
        branchId: input.branchId,
        isSystem: true,
        now,
      });
      await this.accounts.save(cashAccount);
      byCode.set(cashAccount.code, cashAccount);
      createdAccounts += 1;
    }

    const existingCategories = await this.categories.findByCompany(input.companyId);
    const categoryNames = new Set(existingCategories.map((category) => category.name));
    let createdCategories = 0;
    for (const definition of DEFAULT_EXPENSE_CATEGORIES) {
      if (categoryNames.has(definition.name)) continue;
      const account = byCode.get(definition.accountCode);
      if (!account) continue;
      await this.categories.save(
        ExpenseCategory.create({
          companyId: input.companyId,
          name: definition.name,
          nameEn: definition.nameEn,
          accountId: account.id,
          isSystem: true,
          now,
        }),
      );
      createdCategories += 1;
    }

    const chart = ChartOfAccounts.of([...byCode.values()]);
    if (this.audit && input.actorUserId) {
      await this.audit.record({
        companyId: input.companyId,
        actorUserId: input.actorUserId,
        action: 'accounting.chart.changed',
        entityType: 'account',
        entityId: cashAccount.id,
        detail: {
          branchId: input.branchId,
          createdAccounts,
          createdCategories,
        },
      });
    }

    return { chart, cashAccount, createdAccounts, createdCategories };
  }
}
