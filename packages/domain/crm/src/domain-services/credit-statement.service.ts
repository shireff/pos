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
