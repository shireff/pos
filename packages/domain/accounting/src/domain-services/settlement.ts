import { ChartOfAccounts } from '../aggregates/chart-of-accounts';
import { AccountingError } from '../errors';
import type { Account } from '../entities/account';
import { JournalLine } from '../value-objects';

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
  return JournalLine.debit({ accountId: target.id, accountCode: target.code, accountName: target.name, amountPiasters, description });
}

function cr(target: Account, amountPiasters: number, description: string): JournalLine {
  return JournalLine.credit({ accountId: target.id, accountCode: target.code, accountName: target.name, amountPiasters, description });
}

function balanced(lines: JournalLine[], what: string): JournalLine[] {
  const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
  const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
  if (debits !== credits) {
    throw new AccountingError('ENTRY_UNBALANCED', `${what} would post ${debits} debited against ${credits} credited.`, { debits, credits });
  }
  return lines;
}

/**
 * What the provider kept when it settled a card or a wallet sale.
 *
 * The fee is whatever the settlement says it was. If the settlement carries no fee,
 * nothing is posted: a percentage we computed would put a figure in the books the
 * provider never charged, and the bank would then reconcile to a fiction.
 */
export class PaymentFeePosting {
  public static lines(
    input: { feePiasters: number; settlementAccountId: string; reference: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    if (input.feePiasters === 0) return [];
    if (input.feePiasters < 0) {
      throw new AccountingError('ENTRY_LINE_INVALID', 'A settlement fee cannot be negative.', { feePiasters: input.feePiasters });
    }
    const memo = `عمولة تحصيل (${input.reference})`;
    return balanced(
      [
        dr(account(chart, 'payment_fees'), input.feePiasters, memo),
        cr(chart.requirePostable(input.settlementAccountId), input.feePiasters, memo),
      ],
      'The settlement fee',
    );
  }
}

/**
 * A settlement discount agreed after the invoice was issued.
 *
 * Not a till discount: the invoice keeps its own amount on both sides and the
 * discount is a line of its own. A customer who pays early leaves 20 in
 * 56 خصم مسموح به; a supplier who lets us pay early leaves 20 in 46 خصم مكتسب.
 */
export class SettlementDiscountPosting {
  public static allowed(
    input: { discountPiasters: number; reference: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    if (input.discountPiasters === 0) return [];
    const memo = `خصم مسموح به (${input.reference})`;
    return balanced(
      [
        dr(account(chart, 'discount_allowed'), input.discountPiasters, memo),
        cr(account(chart, 'receivable'), input.discountPiasters, memo),
      ],
      'The discount allowed',
    );
  }

  public static received(
    input: { discountPiasters: number; reference: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    if (input.discountPiasters === 0) return [];
    const memo = `خصم مكتسب (${input.reference})`;
    return balanced(
      [
        dr(account(chart, 'payable'), input.discountPiasters, memo),
        cr(account(chart, 'discount_received'), input.discountPiasters, memo),
      ],
      'The discount received',
    );
  }
}

/**
 * Paying a supplier, with what was withheld and what was discounted.
 *
 * The supplier's account is relieved by the whole invoice; the drawer pays what
 * actually left, the withholding sits in 216 until it is handed to the tax office,
 * and a settlement discount sits in 46.
 */
export class SupplierPaymentPosting {
  public static lines(
    input: {
      branchId: string;
      invoicePiasters: number;
      paidPiasters: number;
      withheldPiasters: number;
      discountPiasters: number;
      reference: string;
    },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    const settled = input.paidPiasters + input.withheldPiasters + input.discountPiasters;
    if (settled !== input.invoicePiasters) {
      throw new AccountingError(
        'ENTRY_UNBALANCED',
        `The payment settles ${settled}, not the invoice's ${input.invoicePiasters}.`,
        { settled, invoicePiasters: input.invoicePiasters },
      );
    }
    const memo = `سداد مورد (${input.reference})`;
    const lines: JournalLine[] = [dr(account(chart, 'payable'), input.invoicePiasters, memo)];
    if (input.paidPiasters > 0) lines.push(cr(account(chart, 'cash', input.branchId), input.paidPiasters, memo));
    if (input.withheldPiasters > 0) lines.push(cr(account(chart, 'withholding_tax'), input.withheldPiasters, memo));
    if (input.discountPiasters > 0) lines.push(cr(account(chart, 'discount_received'), input.discountPiasters, memo));
    return balanced(lines, 'The supplier payment');
  }
}
