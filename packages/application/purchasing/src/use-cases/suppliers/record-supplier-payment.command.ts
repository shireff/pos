import { SupplierLedgerEntry } from '@packages/domain-purchasing';
import { SupplierLedgerEntryRepository, SupplierRepository } from '../../ports';

export interface RecordSupplierPaymentInput {
  supplierId: string;
  companyId: string;
  /**
   * What the payment settles on the supplier's account.
   *
   * Stated by the caller rather than derived from the other three: when the parts do
   * not add up, the answer has to name which number is wrong, and a server that
   * computes the gross out of them can only say the total is off.
   */
  grossSettledPiasters: number;
  /** What actually left the drawer or the bank. */
  amountPiasters: number;
  /** Kept back for the tax authority and paid over on the shop's behalf. */
  withheldTaxPiasters?: number | null;
  /** The settlement discount the supplier allowed for paying now. */
  discountPiasters?: number | null;
  paymentMethod: string;
  /** The branch the money left. Omitted means the entry names no branch. */
  branchId?: string | null;
  referenceNumber?: string | null;
  notes?: string | null;
}

export interface RecordSupplierPaymentResult {
  ledgerEntry: SupplierLedgerEntry;
}

/**
 * A payment to a supplier.
 *
 * The supplier's account is relieved by the gross the payment settles, and the three
 * parts that make it up are stored on the row as numbers: what left the bank, what
 * was withheld, and the discount taken. The books post the same four figures, so the
 * subledger and 211 الموردون cannot drift apart by the withholding.
 */
export class RecordSupplierPaymentCommand {
  constructor(
    private readonly ledgerRepo: SupplierLedgerEntryRepository,
    private readonly supplierRepo: SupplierRepository,
  ) {}

  async execute(input: RecordSupplierPaymentInput): Promise<RecordSupplierPaymentResult> {
    const withheld = input.withheldTaxPiasters ?? 0;
    const discount = input.discountPiasters ?? 0;
    const parts = input.amountPiasters + withheld + discount;

    if (input.grossSettledPiasters <= 0) {
      throw new Error('A payment settles something: the gross must be positive');
    }
    if (input.amountPiasters < 0 || withheld < 0 || discount < 0) {
      throw new Error('A payment cannot have a negative part');
    }
    if (parts !== input.grossSettledPiasters) {
      throw new Error(
        `The payment does not add up: paid ${input.amountPiasters} + withheld ${withheld} + discount ${discount} = ${parts}, and the gross it settles is ${input.grossSettledPiasters}.`,
      );
    }

    const supplier = await this.supplierRepo.findById(input.supplierId, input.companyId);
    if (!supplier) {
      throw new Error('Supplier not found');
    }

    const entry = SupplierLedgerEntry.create({
      supplierId: input.supplierId,
      companyId: input.companyId,
      eventType: 'payment',
      amountPiasters: -input.grossSettledPiasters,
      referenceType: 'Payment',
      referenceId: input.referenceNumber ?? null,
      notes: input.notes ?? `Payment via ${input.paymentMethod}`,
      occurredAt: new Date().toISOString(),
      branchId: input.branchId ?? null,
      withheldTaxPiasters: withheld,
      discountPiasters: discount,
    });

    await this.ledgerRepo.append(entry);
    return { ledgerEntry: entry };
  }
}
