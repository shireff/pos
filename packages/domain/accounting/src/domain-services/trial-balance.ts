import type { Account } from '../entities/account';
import type { JournalEntry } from '../entities/journal-entry';
import { normalBalanceOf, type AccountType } from '../value-objects';

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  /** Balance carried in from before the period, debit positive. */
  openingSignedPiasters: number;
  periodDebitPiasters: number;
  periodCreditPiasters: number;
  /** opening + debits - credits. */
  closingSignedPiasters: number;
}

export interface TrialBalance {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totalOpeningDebitPiasters: number;
  totalOpeningCreditPiasters: number;
  totalDebitPiasters: number;
  totalCreditPiasters: number;
  totalClosingDebitPiasters: number;
  totalClosingCreditPiasters: number;
  /** False means the book is damaged. It is computed, never assumed. */
  balanced: boolean;
}

/**
 * ميزان المراجعة: every account's movement in the period, and where it stands.
 *
 * Two checks run on the way out, and both are part of the answer rather than a
 * footnote: the period's debits must equal its credits, and the closing balances
 * must sum to zero. A trial balance that only prints numbers and leaves the reader
 * to add them up is how a broken book survives a month.
 */
export class TrialBalanceService {
  public static build(input: {
    accounts: readonly Account[];
    entries: readonly JournalEntry[];
    from: string;
    to: string;
  }): TrialBalance {
    const fromMs = Date.parse(input.from);
    const toMs = Date.parse(input.to);
    const rows = new Map<string, TrialBalanceRow>();

    for (const account of input.accounts) {
      rows.set(account.id, {
        accountId: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        openingSignedPiasters: 0,
        periodDebitPiasters: 0,
        periodCreditPiasters: 0,
        closingSignedPiasters: 0,
      });
    }

    for (const entry of input.entries) {
      const at = Date.parse(entry.occurredAt);
      if (Number.isNaN(at) || at > toMs) continue;
      const inPeriod = at >= fromMs;
      for (const line of entry.lines) {
        const row = rows.get(line.accountId);
        // A line on an account that is not in the chart is a damaged book, not a
        // row to invent: it would silently unbalance the report.
        if (!row) continue;
        if (inPeriod) {
          row.periodDebitPiasters += line.debitPiasters;
          row.periodCreditPiasters += line.creditPiasters;
        } else {
          row.openingSignedPiasters += line.signedPiasters;
        }
      }
    }

    const listed = [...rows.values()]
      .map((row) => ({
        ...row,
        closingSignedPiasters:
          row.openingSignedPiasters + row.periodDebitPiasters - row.periodCreditPiasters,
      }))
      .filter(
        (row) =>
          row.openingSignedPiasters !== 0 ||
          row.periodDebitPiasters !== 0 ||
          row.periodCreditPiasters !== 0 ||
          row.closingSignedPiasters !== 0,
      )
      .sort((a, b) => a.code.localeCompare(b.code, 'en'));

    const sum = (pick: (row: TrialBalanceRow) => number): number =>
      listed.reduce((total, row) => total + pick(row), 0);
    const positive = (pick: (row: TrialBalanceRow) => number): number =>
      listed.reduce((total, row) => total + Math.max(0, pick(row)), 0);
    const negative = (pick: (row: TrialBalanceRow) => number): number =>
      listed.reduce((total, row) => total + Math.max(0, -pick(row)), 0);

    const totalDebitPiasters = sum((row) => row.periodDebitPiasters);
    const totalCreditPiasters = sum((row) => row.periodCreditPiasters);
    const totalOpeningDebitPiasters = positive((row) => row.openingSignedPiasters);
    const totalOpeningCreditPiasters = negative((row) => row.openingSignedPiasters);
    const totalClosingDebitPiasters = positive((row) => row.closingSignedPiasters);
    const totalClosingCreditPiasters = negative((row) => row.closingSignedPiasters);

    return {
      from: input.from,
      to: input.to,
      rows: listed,
      totalOpeningDebitPiasters,
      totalOpeningCreditPiasters,
      totalDebitPiasters,
      totalCreditPiasters,
      totalClosingDebitPiasters,
      totalClosingCreditPiasters,
      balanced:
        totalDebitPiasters === totalCreditPiasters &&
        totalOpeningDebitPiasters === totalOpeningCreditPiasters &&
        totalClosingDebitPiasters === totalClosingCreditPiasters,
    };
  }

  /** Which column a balance belongs in when it is printed. */
  public static columnOf(type: AccountType, signedPiasters: number): 'debit' | 'credit' {
    const normal = normalBalanceOf(type);
    if (signedPiasters === 0) return normal;
    return signedPiasters > 0 ? 'debit' : 'credit';
  }
}
