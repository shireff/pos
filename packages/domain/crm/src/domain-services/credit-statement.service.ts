import { CreditLedgerEntry } from '../entities';

/**
 * The customer's debt, read from the entries rather than stored on a row.
 *
 * A stored balance drifts: one path forgets to add a charge, another writes the
 * latest amount over the running total, and the shop ends up with a number it
 * believes and cannot explain. The balance here is always the fold of the
 * append-only entries, so it can be re-derived at any time and always agrees
 * with the history.
 *
 * Sign convention: a charge is positive, a payment and a credit note negative.
 */
export interface CreditStatement {
  balancePiasters: number;
  chargedPiasters: number;
  paidPiasters: number;
  entries: number;
}

export type CreditSalePolicy = 'refuse' | 'allow_with_approval';

export interface CreditSaleDecision {
  allowed: boolean;
  code?: 'CREDIT_LIMIT_EXCEEDED' | 'CREDIT_APPROVAL_REQUIRED';
  /** Plain words for the person at the counter. */
  message?: string;
  balanceAfterPiasters: number;
  limitPiasters: number;
}

export class CreditStatementService {
  public static fold(entries: ReadonlyArray<Pick<CreditLedgerEntry, 'amountPiasters'>>): CreditStatement {
    let balancePiasters = 0;
    let chargedPiasters = 0;
    let paidPiasters = 0;
    for (const entry of entries) {
      balancePiasters += entry.amountPiasters;
      if (entry.amountPiasters >= 0) chargedPiasters += entry.amountPiasters;
      else paidPiasters += -entry.amountPiasters;
    }
    return { balancePiasters, chargedPiasters, paidPiasters, entries: entries.length };
  }

  /**
   * Whether this credit sale may go on the customer's account.
   *
   * Refusing is the default. A shop that wants to lend beyond the limit switches
   * the policy on, and then the sale needs a named approver, which is recorded
   * on the charge itself rather than kept in a separate approval table that can
   * disagree with the ledger.
   */
  public static decide(input: {
    entries: ReadonlyArray<Pick<CreditLedgerEntry, 'amountPiasters'>>;
    chargePiasters: number;
    limitPiasters: number;
    policy: CreditSalePolicy;
    approvedByUserId?: string | null;
  }): CreditSaleDecision {
    const balanceAfterPiasters = CreditStatementService.fold(input.entries).balancePiasters + input.chargePiasters;

    if (balanceAfterPiasters <= input.limitPiasters) {
      return { allowed: true, balanceAfterPiasters, limitPiasters: input.limitPiasters };
    }

    if (input.policy === 'allow_with_approval') {
      if (input.approvedByUserId) {
        return { allowed: true, balanceAfterPiasters, limitPiasters: input.limitPiasters };
      }
      return {
        allowed: false,
        code: 'CREDIT_APPROVAL_REQUIRED',
        message: `This sale would put the customer at ${balanceAfterPiasters} piasters against a limit of ${input.limitPiasters}. It needs a manager's approval before it can go on account.`,
        balanceAfterPiasters,
        limitPiasters: input.limitPiasters,
      };
    }

    return {
      allowed: false,
      code: 'CREDIT_LIMIT_EXCEEDED',
      message: `This sale would put the customer at ${balanceAfterPiasters} piasters against a limit of ${input.limitPiasters}. Take another payment method or raise the limit.`,
      balanceAfterPiasters,
      limitPiasters: input.limitPiasters,
    };
  }
}

/** One line of the statement a customer is handed. */
export interface StatementPeriodRow {
  occurredAt: string;
  eventType: string;
  referenceType: string | null;
  referenceId: string | null;
  /** What the customer was charged, in piasters; zero on a payment. */
  debitPiasters: number;
  /** What the customer paid or was credited; zero on a charge. */
  creditPiasters: number;
  /** The balance after this line, so the customer can follow it down the page. */
  balancePiasters: number;
  dueDate: string | null;
}

export interface StatementPeriod {
  from: string;
  to: string;
  /** What was owed before the period began, so the page starts where the last one ended. */
  openingPiasters: number;
  closingPiasters: number;
  chargedPiasters: number;
  paidPiasters: number;
  rows: StatementPeriodRow[];
}

/**
 * The statement over a period, not just the total.
 *
 * A customer who is handed a balance with no history cannot check it, and a
 * shop that cannot show the history ends up arguing about it. Every line here
 * carries the balance after it, and the opening balance is the fold of
 * everything before the period, so the closing figure is the same number the
 * ledger holds for the account.
 */
export class CustomerStatementPeriodService {
  public static build(input: {
    entries: ReadonlyArray<Pick<CreditLedgerEntry, 'amountPiasters' | 'occurredAt' | 'eventType' | 'referenceType' | 'referenceId' | 'dueDate'>>;
    from: string;
    to: string;
  }): StatementPeriod {
    const ordered = [...input.entries].sort(
      (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt),
    );

    let balancePiasters = 0;
    let openingPiasters = 0;
    for (const entry of ordered) {
      if (Date.parse(entry.occurredAt) < Date.parse(input.from)) balancePiasters += entry.amountPiasters;
    }
    openingPiasters = balancePiasters;

    const rows: StatementPeriodRow[] = [];
    let chargedPiasters = 0;
    let paidPiasters = 0;
    for (const entry of ordered) {
      const at = Date.parse(entry.occurredAt);
      if (at < Date.parse(input.from) || at > Date.parse(input.to)) continue;
      balancePiasters += entry.amountPiasters;
      if (entry.amountPiasters >= 0) chargedPiasters += entry.amountPiasters;
      else paidPiasters += -entry.amountPiasters;
      rows.push({
        occurredAt: entry.occurredAt,
        eventType: entry.eventType,
        referenceType: entry.referenceType,
        referenceId: entry.referenceId,
        debitPiasters: entry.amountPiasters > 0 ? entry.amountPiasters : 0,
        creditPiasters: entry.amountPiasters < 0 ? -entry.amountPiasters : 0,
        balancePiasters,
        dueDate: entry.dueDate,
      });
    }

    return {
      from: input.from,
      to: input.to,
      openingPiasters,
      closingPiasters: balancePiasters,
      chargedPiasters,
      paidPiasters,
      rows,
    };
  }
}
