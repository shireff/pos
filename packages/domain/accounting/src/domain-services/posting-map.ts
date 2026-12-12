import { ChartOfAccounts } from '../aggregates/chart-of-accounts';
import { AccountingError } from '../errors';
import type { Account } from '../entities/account';
import type { JournalEntry } from '../entities/journal-entry';
import { JournalLine, type SaleTenderType } from '../value-objects';

/**
 * Every event the product can produce, and where it lands.
 *
 * One function per event, each returning the lines it posts, so the posting map in
 * docs/Accounting_Posting_Map.md is a description of this file and nothing else.
 * A shop of any type is covered: a service shop simply never has stock or a cost of
 * goods, and a shop with stock posts cost on the sale and takes it back on the
 * return.
 */
function accountFor(chart: ChartOfAccounts, role: Parameters<ChartOfAccounts['requireRole']>[0], branchId?: string | null): Account {
  const account = chart.requireRole(role, branchId ?? null);
  chart.requirePostable(account.id);
  return account;
}

function debit(account: Account, amountPiasters: number, description: string): JournalLine {
  return JournalLine.debit({
    accountId: account.id,
    accountCode: account.code,
    accountName: account.name,
    amountPiasters,
    description,
  });
}

function credit(account: Account, amountPiasters: number, description: string): JournalLine {
  return JournalLine.credit({
    accountId: account.id,
    accountCode: account.code,
    accountName: account.name,
    amountPiasters,
    description,
  });
}

/** Where the money went back to. A refund is the mirror of the tender that paid. */
const REFUND_ACCOUNT: Record<SaleTenderType, Parameters<ChartOfAccounts['requireRole']>[0]> = {
  cash: 'cash',
  card: 'bank',
  bank_transfer: 'bank',
  vodafone_cash: 'wallet',
  orange_cash: 'wallet',
  etisalat_cash: 'wallet',
  we_pay: 'wallet',
  instapay: 'wallet',
  customer_credit: 'receivable',
  store_credit: 'store_credit_liability',
};

export interface SaleReturnPostingInput {
  branchId: string;
  returnId: string;
  originalOrderId: string;
  /** What the customer paid for the goods coming back, before tax. */
  netPiasters: number;
  taxPiasters: number;
  /** Everything handed back, which is net plus tax. */
  refundPiasters: number;
  /** What the returned goods cost the shop. Zero for a service. */
  costPiasters: number;
  refundMethod: SaleTenderType;
  reference: string | null;
}

/**
 * A return of a sale.
 *
 * The sale is never touched: the return posts against مردودات المبيعات (a contra
 * revenue account, so the month reads "we sold this much, of which this came back")
 * and takes the output tax back off, then pays the customer through the same rail
 * the sale came in on. With stock, the goods come back into inventory and the cost
 * of goods sold comes back off.
 */
export class SaleReturnPosting {
  public static lines(input: SaleReturnPostingInput, chart: ChartOfAccounts): JournalLine[] {
    const memo = input.reference ? `مرتجع ${input.reference}` : `مرتجع ${input.returnId}`;
    const lines: JournalLine[] = [];
    if (input.netPiasters > 0) {
      lines.push(debit(accountFor(chart, 'sales_returns'), input.netPiasters, memo));
    }
    if (input.taxPiasters > 0) {
      lines.push(debit(accountFor(chart, 'vat_output'), input.taxPiasters, memo));
    }
    const refundAccount = accountFor(
      chart,
      REFUND_ACCOUNT[input.refundMethod],
      input.refundMethod === 'cash' ? input.branchId : null,
    );
    lines.push(credit(refundAccount, input.refundPiasters, memo));
    if (input.costPiasters > 0) {
      lines.push(debit(accountFor(chart, 'inventory'), input.costPiasters, memo));
      lines.push(credit(accountFor(chart, 'cogs'), input.costPiasters, memo));
    }
    const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    if (debits !== credits) {
      throw new AccountingError(
        'ENTRY_UNBALANCED',
        `The return would post ${debits} debited against ${credits} credited.`,
        { debits, credits },
      );
    }
    return lines;
  }
}

export interface PurchasePostingInput {
  branchId: string;
  purchaseId: string;
  netPiasters: number;
  taxPiasters: number;
  totalPiasters: number;
  /** Paid at the counter; the rest goes on the supplier account. */
  paidPiasters: number;
  reference: string | null;
}

/**
 * Goods coming in, on credit or paid at the counter.
 *
 * Stock and input tax are debits; what is still owed to the supplier is a credit,
 * and what was paid leaves the drawer. A service shop never calls this.
 */
export class PurchasePosting {
  public static lines(input: PurchasePostingInput, chart: ChartOfAccounts): JournalLine[] {
    const memo = input.reference ? `مشتريات ${input.reference}` : `مشتريات ${input.purchaseId}`;
    const owed = input.totalPiasters - input.paidPiasters;
    if (owed < 0) {
      throw new AccountingError(
        'ENTRY_UNBALANCED',
        `A purchase paid ${input.paidPiasters} of ${input.totalPiasters}: a payment cannot exceed the invoice.`,
        { paidPiasters: input.paidPiasters, totalPiasters: input.totalPiasters },
      );
    }
    const lines: JournalLine[] = [];
    if (input.netPiasters > 0) lines.push(debit(accountFor(chart, 'inventory'), input.netPiasters, memo));
    if (input.taxPiasters > 0) lines.push(debit(accountFor(chart, 'vat_input'), input.taxPiasters, memo));
    if (owed > 0) lines.push(credit(accountFor(chart, 'payable'), owed, memo));
    if (input.paidPiasters > 0) lines.push(credit(accountFor(chart, 'cash', input.branchId), input.paidPiasters, memo));
    const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    if (debits !== credits) {
      throw new AccountingError(
        'ENTRY_UNBALANCED',
        `The purchase would post ${debits} debited against ${credits} credited.`,
        { debits, credits },
      );
    }
    return lines;
  }
}

/**
 * Opening and closing a shift.
 *
 * Opening moves the float from the safe into the branch drawer; closing moves the
 * counted cash back. Neither is revenue and neither is a cost: the money was
 * already the shop's and only changed place. A shop that keeps its float in the
 * drawer all the time never posts these, and its drawer carries the float from the
 * day it started.
 */
export class ShiftCashTransfer {
  public static openLines(
    input: { branchId: string; amountPiasters: number; shiftId: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    return ShiftCashTransfer.transfer(input, chart, 'open');
  }

  public static closeLines(
    input: { branchId: string; amountPiasters: number; shiftId: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    return ShiftCashTransfer.transfer(input, chart, 'close');
  }

  private static transfer(
    input: { branchId: string; amountPiasters: number; shiftId: string },
    chart: ChartOfAccounts,
    direction: 'open' | 'close',
  ): JournalLine[] {
    if (input.amountPiasters === 0) return [];
    const drawer = accountFor(chart, 'cash', input.branchId);
    const safe = accountFor(chart, 'safe');
    const memo =
      direction === 'open' ? `عهدة افتتاح وردية ${input.shiftId}` : `إغلاق وردية ${input.shiftId}`;
    return direction === 'open'
      ? [debit(drawer, input.amountPiasters, memo), credit(safe, input.amountPiasters, memo)]
      : [debit(safe, input.amountPiasters, memo), credit(drawer, input.amountPiasters, memo)];
  }
}

export interface ShiftCashVarianceInput {
  branchId: string;
  shiftId: string;
  /** What the drawer should hold: the float plus what came in, less what went out. */
  expectedPiasters: number;
  /** What the cashier counted. */
  countedPiasters: number;
}

/**
 * The drawer counted to something other than the books say it should.
 *
 * Closing moves the counted cash out of the drawer and back to the safe, so after
 * that the drawer is left holding the difference: a debit balance when it is short
 * (the money is missing) and a credit balance when it is over (money appeared).
 * This entry takes that residue off the drawer and puts it on فروق الخزينة, so the
 * drawer ends the shift at zero and the difference is a named line the owner can
 * read, not a number that quietly disappeared.
 */
export class ShiftCashVariance {
  public static lines(input: ShiftCashVarianceInput, chart: ChartOfAccounts): JournalLine[] {
    const difference = input.countedPiasters - input.expectedPiasters;
    if (difference === 0) return [];
    const drawer = accountFor(chart, 'cash', input.branchId);
    const variance = accountFor(chart, 'cash_variance');
    const memo = `فرق خزينة وردية ${input.shiftId}`;
    return difference > 0
      ? [debit(drawer, difference, memo), credit(variance, difference, memo)]
      : [debit(variance, -difference, memo), credit(drawer, -difference, memo)];
  }
}

export interface OpeningBalanceLine {
  accountId: string;
  /** Exactly one of the two sides. */
  debitPiasters?: number;
  creditPiasters?: number;
}

/**
 * Opening balances, when a shop starts using the books mid-life.
 *
 * Whatever the shop already owns and owes is entered once, and the difference is
 * capital: the books open balanced because the owner's equity is what makes them.
 */
export class OpeningBalances {
  public static lines(
    input: { lines: readonly OpeningBalanceLine[] },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    const lines: JournalLine[] = [];
    for (const line of input.lines) {
      const account = chart.requirePostable(line.accountId);
      const amount = line.debitPiasters ?? line.creditPiasters ?? 0;
      if (amount <= 0) continue;
      lines.push(
        line.debitPiasters
          ? debit(account, amount, 'رصيد افتتاحي')
          : credit(account, amount, 'رصيد افتتاحي'),
      );
    }
    const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    const difference = debits - credits;
    if (difference === 0) return lines;
    const capital = accountFor(chart, 'capital');
    lines.push(
      difference > 0
        ? credit(capital, difference, 'رصيد افتتاحي')
        : debit(capital, -difference, 'رصيد افتتاحي'),
    );
    return lines;
  }
}

/**
 * The year-end closing entry.
 *
 * Revenue and expense accounts are emptied into retained earnings, so the new year
 * starts from zero on both and the profit of the old one is a figure in equity
 * rather than a balance left hanging in a revenue account. Each account is closed
 * by its own balance, computed from the entries, never by a typed number.
 */
export class ClosingEntry {
  public static lines(
    input: { accounts: readonly Account[]; entries: readonly JournalEntry[]; to: string },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    const toMs = Date.parse(input.to);
    const balances = new Map<string, number>();
    for (const entry of input.entries) {
      const at = Date.parse(entry.occurredAt);
      if (Number.isNaN(at) || at > toMs) continue;
      for (const line of entry.lines) {
        balances.set(line.accountId, (balances.get(line.accountId) ?? 0) + line.signedPiasters);
      }
    }

    const lines: JournalLine[] = [];
    for (const account of input.accounts) {
      if (account.type !== 'revenue' && account.type !== 'expense') continue;
      const balance = balances.get(account.id) ?? 0;
      if (balance === 0) continue;
      chart.requirePostable(account.id);
      lines.push(
        balance > 0
          ? credit(account, balance, 'إقفال الحسابات')
          : debit(account, -balance, 'إقفال الحسابات'),
      );
    }
    if (lines.length === 0) return [];
    const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    // More debits than credits means the year made a profit, and a profit is a
    // credit to retained earnings. The sign is the whole entry: get it wrong and
    // the closing is the one posting that does not balance.
    const result = debits - credits;
    const retained = accountFor(chart, 'retained_earnings');
    lines.push(
      result > 0
        ? credit(retained, result, 'إقفال الحسابات')
        : debit(retained, -result, 'إقفال الحسابات'),
    );
    return lines;
  }
}

/**
 * A customer paying in advance, before there is an invoice.
 *
 * The money is not revenue yet: it is a liability until the goods or the service
 * are delivered, and the sale releases it. Posting it straight to revenue would
 * book a sale that has not happened.
 */
export class CustomerAdvancePosting {
  public static lines(
    input: { branchId: string; amountPiasters: number; reference: string | null },
    chart: ChartOfAccounts,
  ): JournalLine[] {
    const memo = input.reference ? `دفعة مقدمة ${input.reference}` : 'دفعة مقدمة من عميل';
    return [
      debit(accountFor(chart, 'cash', input.branchId), input.amountPiasters, memo),
      credit(accountFor(chart, 'customer_advances'), input.amountPiasters, memo),
    ];
  }
}
