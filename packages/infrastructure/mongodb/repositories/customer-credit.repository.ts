import { CreditLedgerEntry, CreditStatementService, type CreditSalePolicy } from '@packages/domain-crm';
import type { CreditSaleChargeInput, CustomerCreditPort } from '@packages/application-sales';
import { CreditSaleRefusedError } from '@packages/application-sales';
import { MongoCreditLedgerEntryRepository } from './credit-ledger-entry.repository';
import { MongoCustomerRepository } from './customer.repository';

/**
 * The customer's account, as the sale path sees it.
 *
 * The balance is folded from the append-only entries every time, never read from
 * a stored total, so a charge and the debt it created cannot disagree. The limit
 * comes from the customer record, and the policy (refuse, or allow with a named
 * approval) comes from the shop's settings.
 */
export class MongoCustomerCreditPort implements CustomerCreditPort {
  public constructor(
    private readonly policy: () => CreditSalePolicy,
    private readonly entries = new MongoCreditLedgerEntryRepository(),
    private readonly customers = new MongoCustomerRepository(),
  ) {}

  async chargeForSale(
    input: CreditSaleChargeInput,
  ): Promise<{ balancePiasters: number; limitPiasters: number }> {
    const customer = await this.customers.findById(input.customerId, input.companyId);
    if (!customer) {
      throw new CreditSaleRefusedError(
        'CREDIT_NEEDS_CUSTOMER',
        'This customer is not on file, so there is no account to put the sale on.',
      );
    }

    const entries = await this.entries.findByCustomer(input.customerId, input.companyId, 10000, 0);
    const decision = CreditStatementService.decide({
      entries,
      chargePiasters: input.amountPiasters,
      limitPiasters: customer.creditLimitPiasters,
      policy: this.policy(),
      approvedByUserId: input.approvedByUserId ?? null,
    });

    if (!decision.allowed) {
      throw new CreditSaleRefusedError(
        decision.code ?? 'CREDIT_LIMIT_EXCEEDED',
        decision.message ?? 'This sale cannot go on the customer account.',
      );
    }

    // The due date is the shop's terms, not the moment of the sale: a
    // wholesaler who gives 30 days has not made the money late by selling today.
    const occurredAt = new Date().toISOString();
    const dueDate =
      input.dueDate ??
      (customer.creditTermsDays > 0
        ? new Date(Date.parse(occurredAt) + customer.creditTermsDays * 24 * 60 * 60 * 1000).toISOString()
        : null);

    await this.entries.append(
      CreditLedgerEntry.create({
        companyId: input.companyId,
        customerId: input.customerId,
        eventType: 'purchase_on_credit',
        amountPiasters: input.amountPiasters,
        referenceType: 'order',
        referenceId: input.orderId,
        dueDate,
        occurredAt,
      }),
    );

    return {
      balancePiasters: decision.balanceAfterPiasters,
      limitPiasters: decision.limitPiasters,
    };
  }
}
