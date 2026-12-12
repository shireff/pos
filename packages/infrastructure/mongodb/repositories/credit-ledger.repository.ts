import { CreditLedger, CreditStatementService } from '@packages/domain-crm';
import { CreditLedgerBalanceRepository } from '@packages/application-crm';
import { MongoCreditLedgerEntryRepository } from './credit-ledger-entry.repository';
import { MongoCustomerRepository } from './customer.repository';

/**
 * A customer's credit standing, derived rather than stored.
 *
 * This used to read the latest entry and report its amount as the balance, and
 * hard-code a limit of zero. Two charges in a row therefore left the balance at
 * the second one, and every credit sale was refused because the limit was always
 * zero. The balance is now the fold of the append-only entries, and the limit is
 * the one on the customer record the owner actually set.
 *
 * There is no `save`: a balance is not a field to write. Charges and payments are
 * appended as entries, and this reads them back.
 */
export class MongoCreditLedgerBalanceRepository implements CreditLedgerBalanceRepository {
  public constructor(
    private readonly entries = new MongoCreditLedgerEntryRepository(),
    private readonly customers = new MongoCustomerRepository(),
  ) {}

  async findByCustomer(customerId: string, companyId: string): Promise<CreditLedger | null> {
    const customer = await this.customers.findById(customerId, companyId);
    const entries = await this.entries.findByCustomer(customerId, companyId, 10000, 0);
    if (!customer && entries.length === 0) return null;

    const statement = CreditStatementService.fold(entries);
    return CreditLedger.reconstitute({
      companyId,
      customerId,
      balancePiasters: statement.balancePiasters,
      creditLimitPiasters: customer?.creditLimitPiasters ?? 0,
    });
  }

  async save(): Promise<void> {
    throw new Error(
      'A credit balance is derived from credit_ledger_entries and cannot be written; append an entry instead',
    );
  }
}
