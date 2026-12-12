import { ChartOfAccounts } from '../aggregates/chart-of-accounts';
import { AccountingError } from '../errors';
import type { Account } from '../entities/account';
import { JournalLine } from '../value-objects';

/**
 * Goods that leave the shop before the invoice is written.
 *
 * A wholesale counter hands over the goods and invoices later, sometimes days later.
 * Until the invoice exists there is no revenue, no tax and no receivable, but the
 * stock has gone: the cost sits in 118 بضاعة مسلمة ولم تُفوتر, which is an asset
 * because the shop still owns the value it delivered. When the invoice follows, 118
 * empties into cost of sales and the sale posts in full.
 *
 * Two postings, and the second one is the reason the first exists: a delivery that is
 * never invoiced leaves a balance somebody has to chase, which is exactly what a
 * report of 118 is for.
 */
function account(
  chart: ChartOfAccounts,
  role: Parameters<ChartOfAccounts['requireRole']>[0],
  branchId?: string | null,
): Account {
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

/**
 * The delivery note: the goods leave the shelf and the cost moves, nothing else.
 *
 * No revenue and no tax, because the shop has not invoiced and owes no tax yet. The
 * cost is what the goods cost, taken from the same snapshot the sale would use, so
 * the two documents cannot disagree about it.
 */
export class DeliveryNotePosting {
  public static lines(
    input: { costPiasters: number; reference: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    if (input.costPiasters <= 0) {
      return [];
    }
    const memo = `بضاعة مسلمة (${input.reference})`;
    return assertBalanced(
      [
        dr(account(chart, 'goods_delivered_not_invoiced'), input.costPiasters, memo),
        cr(account(chart, 'inventory'), input.costPiasters, memo),
      ],
      'The delivery note',
    );
  }
}

/**
 * The invoice that follows a delivery.
 *
 * The sale posts in full: the customer owes the gross, revenue and output tax are
 * recognised, and the cost of goods sold is charged against 118 rather than against
 * inventory. The stock already left, so charging 113 again would take it twice, and
 * 118 would sit there forever with a balance nobody could explain.
 */
export class DeliveredGoodsInvoicePosting {
  public static lines(
    input: {
      netPiasters: number;
      taxPiasters: number;
      /** What the delivered goods cost, and therefore what 118 is carrying. */
      costPiasters: number;
      reference: string;
    },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    const gross = input.netPiasters + input.taxPiasters;
    if (gross <= 0) {
      throw new AccountingError(
        'ENTRY_LINE_INVALID',
        'An invoice has to be for something: the net and the tax cannot both be zero.',
        { netPiasters: input.netPiasters, taxPiasters: input.taxPiasters },
      );
    }
    const memo = `فاتورة بضاعة مسلمة (${input.reference})`;
    const lines: JournalLine[] = [dr(account(chart, 'receivable'), gross, memo)];
    if (input.netPiasters > 0) lines.push(cr(account(chart, 'revenue_sales'), input.netPiasters, memo));
    if (input.taxPiasters > 0) lines.push(cr(account(chart, 'vat_output'), input.taxPiasters, memo));
    if (input.costPiasters > 0) {
      lines.push(dr(account(chart, 'cogs'), input.costPiasters, memo));
      lines.push(cr(account(chart, 'goods_delivered_not_invoiced'), input.costPiasters, memo));
    }
    return assertBalanced(lines, 'The invoice for delivered goods');
  }
}
