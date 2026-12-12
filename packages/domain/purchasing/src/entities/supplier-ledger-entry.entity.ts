import { Identifier } from '@packages/shared-kernel';

export interface SupplierLedgerEntryProps {
  id: string;
  supplierId: string;
  companyId: string;
  eventType: 'invoice' | 'payment' | 'credit_note' | 'return_debit' | 'adjustment';
  amountPiasters: number;
  referenceType: string | null;
  referenceId: string | null;
  notes: string | null;
  occurredAt: string;
  createdAt: string;
  /**
   * The parts of a supplier payment, as numbers.
   *
   * A payment settles the gross, and part of the gross may be withheld for the tax
   * authority and part may be a settlement discount the supplier allowed. Those are
   * figures a withholding report reads; a note is for a human, so they are stored
   * as fields rather than parsed back out of prose.
   */
  branchId?: string | null;
  withheldTaxPiasters?: number | null;
  discountPiasters?: number | null;
}

export class SupplierLedgerEntry {
  public readonly id: string;
  public readonly supplierId: string;
  public readonly companyId: string;
  public readonly eventType: 'invoice' | 'payment' | 'credit_note' | 'return_debit' | 'adjustment';
  public readonly amountPiasters: number;
  public readonly referenceType: string | null;
  public readonly referenceId: string | null;
  public readonly notes: string | null;
  public readonly occurredAt: string;
  public readonly createdAt: string;
  /** The branch the money moved in, when the entry belongs to one. */
  public readonly branchId: string | null;
  /** Kept back for the tax authority on this payment. */
  public readonly withheldTaxPiasters: number | null;
  /** The settlement discount the supplier allowed on this payment. */
  public readonly discountPiasters: number | null;

  private constructor(props: SupplierLedgerEntryProps) {
    this.id = props.id;
    this.supplierId = props.supplierId;
    this.companyId = props.companyId;
    this.eventType = props.eventType;
    this.amountPiasters = props.amountPiasters;
    this.referenceType = props.referenceType;
    this.referenceId = props.referenceId;
    this.notes = props.notes;
    this.occurredAt = props.occurredAt;
    this.createdAt = props.createdAt;
    this.branchId = props.branchId ?? null;
    this.withheldTaxPiasters = props.withheldTaxPiasters ?? null;
    this.discountPiasters = props.discountPiasters ?? null;
  }

  public static create(props: Omit<SupplierLedgerEntryProps, 'id' | 'createdAt'>): SupplierLedgerEntry {
    const now = new Date().toISOString();
    return new SupplierLedgerEntry({
      id: Identifier.generate(),
      ...props,
      createdAt: now,
    });
  }

  public static reconstitute(props: SupplierLedgerEntryProps): SupplierLedgerEntry {
    return new SupplierLedgerEntry(props);
  }
}
