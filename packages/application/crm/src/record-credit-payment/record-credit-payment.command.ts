import { CreditLedgerEntry } from '@packages/domain-crm';
import { CreditLedgerBalanceRepository, CreditLedgerRepository } from '../ports';

export interface RecordCreditPaymentInput {
  companyId: string;
  customerId: string;
  amountPiasters: number;
  paymentMethod: string;
  referenceNumber?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
}

export interface RecordCreditPaymentResult {
  entry: CreditLedgerEntry;
  newBalance: number;
}

export class RecordCreditPaymentCommand {
  constructor(
    private readonly creditLedgerRepo: CreditLedgerBalanceRepository,
    private readonly creditEntryRepo: CreditLedgerRepository,
  ) {}

  async execute(input: RecordCreditPaymentInput): Promise<RecordCreditPaymentResult> {
    const ledger = await this.creditLedgerRepo.findByCustomer(input.customerId, input.companyId);
    if (!ledger) {
      throw new Error('Credit ledger not found for customer');
    }

    // The payment is one append-only entry; the balance is the fold of them, so
    // there is no stored total to keep in step.
    const entry = CreditLedgerEntry.create({
      companyId: input.companyId,
      customerId: input.customerId,
      eventType: 'payment',
      amountPiasters: -input.amountPiasters,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      paymentMethod: input.paymentMethod,
      referenceNumber: input.referenceNumber ?? null,
      occurredAt: new Date().toISOString(),
    });

    await this.creditEntryRepo.append(entry);

    const after = await this.creditLedgerRepo.findByCustomer(input.customerId, input.companyId);

    return {
      entry,
      newBalance: after?.balancePiasters ?? 0,
    };
  }
}
