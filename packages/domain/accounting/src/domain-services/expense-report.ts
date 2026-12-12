import type { Account } from '../entities/account';
import type { ExpenseCategory } from '../entities/expense-category';
import type { JournalEntry } from '../entities/journal-entry';
import type { AccountType } from '../value-objects';

export interface ExpenseReportRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  categoryName: string | null;
  debitPiasters: number;
  creditPiasters: number;
  netPiasters: number;
  /**
   * Spending that is an expense, or money that will come back (an advance on
   * salary). Mixing the two is how a shop convinces itself it spent more than it did.
   */
  kind: 'expense' | 'advance';
}

export interface ExpenseReport {
  from: string;
  to: string;
  rows: ExpenseReportRow[];
  totalExpensePiasters: number;
  totalAdvancePiasters: number;
}

/**
 * What the shop spent, by the category it named when it paid.
 *
 * Only accounts of type expense count as spending. An advance sits in assets
 * because it is recoverable: it leaves the drawer, and it is not a cost until the
 * employee works it off.
 */
export class ExpenseReportService {
  public static build(input: {
    accounts: readonly Account[];
    categories: readonly ExpenseCategory[];
    entries: readonly JournalEntry[];
    from: string;
    to: string;
  }): ExpenseReport {
    const fromMs = Date.parse(input.from);
    const toMs = Date.parse(input.to);
    const accountsById = new Map(input.accounts.map((account) => [account.id, account]));
    const categoryByAccount = new Map(
      input.categories.map((category) => [category.accountId, category.name]),
    );

    const totals = new Map<string, { debit: number; credit: number }>();
    for (const entry of input.entries) {
      const at = Date.parse(entry.occurredAt);
      if (Number.isNaN(at) || at < fromMs || at > toMs) continue;
      for (const line of entry.lines) {
        const account = accountsById.get(line.accountId);
        if (!account) continue;
        const isAdvance = account.role === 'employee_advances';
        if (account.type !== 'expense' && !isAdvance) continue;
        const current = totals.get(account.id) ?? { debit: 0, credit: 0 };
        current.debit += line.debitPiasters;
        current.credit += line.creditPiasters;
        totals.set(account.id, current);
      }
    }

    const rows: ExpenseReportRow[] = [...totals.entries()]
      .map(([accountId, total]) => {
        const account = accountsById.get(accountId);
        if (!account) throw new Error(`Account ${accountId} vanished between two lines of the report`);
        return {
          accountId,
          code: account.code,
          name: account.name,
          type: account.type,
          categoryName: categoryByAccount.get(accountId) ?? null,
          debitPiasters: total.debit,
          creditPiasters: total.credit,
          netPiasters: total.debit - total.credit,
          kind: account.role === 'employee_advances' ? ('advance' as const) : ('expense' as const),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code, 'en'));

    return {
      from: input.from,
      to: input.to,
      rows,
      totalExpensePiasters: rows
        .filter((row) => row.kind === 'expense')
        .reduce((sum, row) => sum + row.netPiasters, 0),
      totalAdvancePiasters: rows
        .filter((row) => row.kind === 'advance')
        .reduce((sum, row) => sum + row.netPiasters, 0),
    };
  }
}
