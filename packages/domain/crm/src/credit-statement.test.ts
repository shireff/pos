import { describe, it, expect } from 'vitest';
import { CreditStatementService } from './domain-services/credit-statement.service';

/**
 * The balance is a fold of the entries, never a stored number, so it can be
 * re-derived and always agrees with the history. And a credit sale is refused by
 * default once it would pass the limit.
 */
const charge = (amountPiasters: number) => ({ amountPiasters });
const payment = (amountPiasters: number) => ({ amountPiasters: -amountPiasters });

describe('CreditStatementService', () => {
  it('folds charges and payments into a balance', () => {
    const statement = CreditStatementService.fold([charge(5000), charge(2500), payment(3000)]);
    expect(statement.balancePiasters).toBe(4500);
    expect(statement.chargedPiasters).toBe(7500);
    expect(statement.paidPiasters).toBe(3000);
    expect(statement.entries).toBe(3);
  });

  it('is zero for a customer with no entries', () => {
    expect(CreditStatementService.fold([]).balancePiasters).toBe(0);
  });

  it('allows a charge that stays inside the limit', () => {
    const decision = CreditStatementService.decide({
      entries: [charge(2000)],
      chargePiasters: 3000,
      limitPiasters: 10000,
      policy: 'refuse',
    });
    expect(decision.allowed).toBe(true);
    expect(decision.balanceAfterPiasters).toBe(5000);
  });

  it('refuses a charge past the limit by default, with the figures in the message', () => {
    const decision = CreditStatementService.decide({
      entries: [charge(9000)],
      chargePiasters: 3000,
      limitPiasters: 10000,
      policy: 'refuse',
    });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe('CREDIT_LIMIT_EXCEEDED');
    expect(decision.message).toMatch(/12000 piasters against a limit of 10000/);
  });

  it('asks for an approver when the shop allows lending past the limit', () => {
    const decision = CreditStatementService.decide({
      entries: [charge(9000)],
      chargePiasters: 3000,
      limitPiasters: 10000,
      policy: 'allow_with_approval',
    });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe('CREDIT_APPROVAL_REQUIRED');
  });

  it('lets the same charge through once an approver is named', () => {
    const decision = CreditStatementService.decide({
      entries: [charge(9000)],
      chargePiasters: 3000,
      limitPiasters: 10000,
      policy: 'allow_with_approval',
      approvedByUserId: 'manager-1',
    });
    expect(decision.allowed).toBe(true);
    expect(decision.balanceAfterPiasters).toBe(12000);
  });

  it('does not ask for an approval when the charge fits, whatever the policy', () => {
    const decision = CreditStatementService.decide({
      entries: [],
      chargePiasters: 1000,
      limitPiasters: 10000,
      policy: 'allow_with_approval',
    });
    expect(decision.allowed).toBe(true);
  });
});
