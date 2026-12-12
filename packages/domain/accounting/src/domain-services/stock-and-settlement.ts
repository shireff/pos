import { ChartOfAccounts } from '../aggregates/chart-of-accounts';
import { AccountingError } from '../errors';
import type { Account } from '../entities/account';
import { JournalLine } from '../value-objects';

/**
 * The postings a stock event and a settlement need, so that stock never moves
 * without the books noticing.
 *
 * Every function here refuses to invent a figure: the amount is what the event
 * says it was (a write-off's cost, a settlement's fee), never a rate we compute.
 */
function account(chart: ChartOfAccounts, role: Parameters<ChartOfAccounts['requireRole']>[0], branchId?: string | null): Account {
  const found = chart.requireRole(role, branchId ?? null);
  chart.requirePostable(found.id);
  return found;
}

function dr(target: Account, amountPiasters: number, description: string): JournalLine {
  return JournalLine.debit({
    accountId: target.id,
    accountCode: target.code,
    accountName: target.name,
    amountPiasters,
    description,
  });
}

function cr(target: Account, amountPiasters: number, description: string): JournalLine {
  return JournalLine.credit({
    accountId: target.id,
    accountCode: target.code,
    accountName: target.name,
    amountPiasters,
    description,
  });
}

function assertBalanced(lines: JournalLine[], what: string): JournalLine[] {
  const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
  const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
  if (debits !== credits) {
    throw new AccountingError(
      'ENTRY_UNBALANCED',
      `${what} would post ${debits} debited against ${credits} credited.`,
      { debits, credits },
    );
  }
  return lines;
}

/** Expiry, damage and a count difference are three events, with three accounts. */
export type StockWriteOffKind = 'expiry' | 'damage';

/**
 * Stock that leaves without being sold.
 *
 * The reason decides the account: expired goods are 531 هالك صلاحية, damaged goods
 * are 532 تلف, and neither is a count difference. The event and its posting are
 * one transaction at the call site, so stock cannot disappear quietly.
 */
export class StockWriteOffPosting {
  public static lines(
    input: { kind: StockWriteOffKind; costPiasters: number; reference: string; reason: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    if (input.costPiasters <= 0) {
      throw new AccountingError(
        'ENTRY_LINE_INVALID',
        'A write-off names what it cost; zero is not a write-off.',
        { costPiasters: input.costPiasters },
      );
    }
    if (input.reason.trim() === '') {
      throw new AccountingError(
        'ENTRY_MEMO_REQUIRED',
        'A write-off records why the stock left, in words.',
        { reference: input.reference },
      );
    }
    const expense = account(chart, input.kind === 'expiry' ? 'expiry_write_off' : 'damage_write_off');
    const memo = `${input.reason} (${input.reference})`;
    return assertBalanced(
      [dr(expense, input.costPiasters, memo), cr(account(chart, 'inventory'), input.costPiasters, memo)],
      'The write-off',
    );
  }
}

/**
 * A stock count that does not agree with the shelf.
 *
 * A shortage is a cost, a surplus reduces it, and both go to 54 فروق الجرد: a count
 * difference is not damage and not expiry, so it never shares their account.
 */
export class StockCountVariancePosting {
  public static lines(
    input: { differencePiasters: number; reference: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    if (input.differencePiasters === 0) return [];
    const variance = account(chart, 'stock_count_variance');
    const inventory = account(chart, 'inventory');
    const memo = `فروق جرد (${input.reference})`;
    const amount = Math.abs(input.differencePiasters);
    return input.differencePiasters > 0
      ? assertBalanced([dr(variance, amount, memo), cr(inventory, amount, memo)], 'The count shortage')
      : assertBalanced([dr(inventory, amount, memo), cr(variance, amount, memo)], 'The count surplus');
  }
}

/**
 * Goods going back to the supplier.
 *
 * The supplier's account is relieved by the full credit note; the goods leave
 * through 45 مردودات المشتريات, a contra-inventory account, and the input tax goes
 * back off. The inventory account itself is untouched, so the goods bought and the
 * goods returned each read at their own amount.
 */
export class PurchaseReturnPosting {
  public static lines(
    input: { netPiasters: number; taxPiasters: number; totalPiasters: number; reference: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    const memo = `مردود مشتريات (${input.reference})`;
    const lines: JournalLine[] = [];
    if (input.netPiasters > 0) lines.push(cr(account(chart, 'purchase_returns'), input.netPiasters, memo));
    if (input.taxPiasters > 0) lines.push(cr(account(chart, 'vat_input'), input.taxPiasters, memo));
    lines.push(dr(account(chart, 'payable'), input.totalPiasters, memo));
    return assertBalanced(lines, 'The purchase return');
  }
}
