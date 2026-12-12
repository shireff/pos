import type { PurchaseOrder } from '@packages/domain-purchasing';
import type { SupplierInvoice } from '@packages/domain-purchasing';
import type {
  PurchaseOrderRepository,
  SupplierInvoiceRepository,
  SupplierLedgerEntryRepository,
} from '@packages/application-purchasing';
import type { SupplierLedgerEntry } from '@packages/domain-purchasing';
import type {
  LedgerPostingResult,
  PurchaseLedgerPort,
  UndoPosting,
  PurchasePostingInput,
  PurchaseReturnPostingInput,
  SupplierPaymentPostingInput,
} from '@packages/application-accounting';

/**
 * Maps a supplier invoice onto the ledger's own shape.
 *
 * The invoice is the document that carries the money: its total and the tax inside
 * it are taken as given, never recomputed from the purchase order, because the
 * supplier's paper is what the shop owes and what the tax authority reads. The
 * branch comes from the purchase order the invoice belongs to.
 */
export function invoiceToPurchasePosting(
  invoice: SupplierInvoice,
  purchaseOrder: PurchaseOrder | null,
  paidPiasters = 0,
): PurchasePostingInput {
  return {
    companyId: invoice.companyId,
    branchId: purchaseOrder?.branchId ?? null,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    occurredAt: invoice.invoiceDate,
    netPiasters: invoice.totalAmountPiasters - invoice.taxAmountPiasters,
    taxPiasters: invoice.taxAmountPiasters,
    totalPiasters: invoice.totalAmountPiasters,
    paidPiasters,
  };
}

/**
 * Maps a supplier credit note onto the ledger's own shape.
 *
 * The note's amount is the gross the supplier took off the account. The tax inside
 * it is whatever the note states; a note that states none is a net return, which is
 * the honest reading of a document that does not mention tax.
 */
export function creditNoteToReturnPosting(
  entry: SupplierLedgerEntry,
  taxPiasters: number,
  branchId: string | null = null,
): PurchaseReturnPostingInput {
  const totalPiasters = Math.abs(entry.amountPiasters);
  return {
    companyId: entry.companyId,
    branchId,
    creditNoteId: entry.id,
    reference: entry.referenceId,
    occurredAt: entry.occurredAt,
    netPiasters: totalPiasters - taxPiasters,
    taxPiasters,
    totalPiasters,
    reason: entry.notes ?? 'مردود مشتريات',
  };
}

/**
 * Maps a supplier payment onto the ledger's own shape.
 *
 * The gross settled and the three parts are read from the row itself, never
 * recomputed: the row is what the shop recorded, and the books have to agree with
 * it or the withholding report and 211 will disagree by the withheld amount.
 */
export function supplierPaymentToPosting(entry: SupplierLedgerEntry): SupplierPaymentPostingInput {
  const gross = Math.abs(entry.amountPiasters);
  const withheld = entry.withheldTaxPiasters ?? 0;
  const discount = entry.discountPiasters ?? 0;
  return {
    companyId: entry.companyId,
    branchId: entry.branchId,
    paymentId: entry.id,
    reference: entry.referenceId,
    occurredAt: entry.occurredAt,
    grossSettledPiasters: gross,
    paidPiasters: gross - withheld - discount,
    withheldTaxPiasters: withheld,
    discountPiasters: discount,
  };
}

/**
 * The invoice repository that also posts the purchase.
 *
 * Posting happens before the invoice is written, so an invoice in the database
 * always has its ledger entry: if the books refuse it, the invoice fails and the
 * route says so. The posting is idempotent on the invoice id, so a retried request
 * posts nothing new.
 */
export class LedgerPostingSupplierInvoiceRepository implements SupplierInvoiceRepository {
  constructor(
    private readonly inner: SupplierInvoiceRepository,
    private readonly purchaseOrders: PurchaseOrderRepository,
    private readonly ledger: PurchaseLedgerPort,
    /** Undoes the posting when the invoice itself is refused. */
    private readonly undo?: UndoPosting,
  ) {}

  async findById(id: string): Promise<SupplierInvoice | null> {
    return this.inner.findById(id);
  }

  async findByPurchaseOrder(purchaseOrderId: string): Promise<SupplierInvoice[]> {
    return this.inner.findByPurchaseOrder(purchaseOrderId);
  }

  async save(invoice: SupplierInvoice): Promise<void> {
    const purchaseOrder = await this.purchaseOrders.findById(invoice.purchaseOrderId, invoice.companyId);
    const posted = await this.ledger.postPurchase(invoiceToPurchasePosting(invoice, purchaseOrder));
    try {
      await this.inner.save(invoice);
    } catch (error) {
      await this.undoPosting(invoice.companyId, posted, `رفض حفظ فاتورة المورد ${invoice.invoiceNumber}`);
      throw error;
    }
  }

  /** The mirror image of posting first: no ledger line without its document. */
  private async undoPosting(
    companyId: string,
    posted: LedgerPostingResult,
    reason: string,
  ): Promise<void> {
    if (!posted.posted || !posted.entryId || !this.undo) return;
    try {
      await this.undo.execute({ companyId, entryId: posted.entryId, reason });
    } catch (undoError) {
      // The posting stands and the document does not exist. That is the one state
      // nobody may be told about quietly.
      throw new Error(
        `The document was refused and its posting ${posted.entryId} could not be undone: ${(undoError as Error).message}`,
      );
    }
  }
}

/**
 * The supplier ledger that also posts what it records.
 *
 * A credit note posts as a purchase return, and a payment posts against the supplier
 * and the drawer with its withheld tax and discount on their own accounts. An
 * adjustment is neither, so it records without posting. The tax a note states is
 * given per request, because the note is the only thing that knows it; a payment's
 * parts are on the row itself.
 */
export class LedgerPostingSupplierLedgerRepository implements SupplierLedgerEntryRepository {
  constructor(
    private readonly inner: SupplierLedgerEntryRepository,
    private readonly ledger: PurchaseLedgerPort,
    private readonly taxPiasters: number,
    /** The branch the return belongs to, so the branch report shows it. */
    private readonly branchId: string | null = null,
    /** Undoes the posting when the row itself is refused. */
    private readonly undo?: UndoPosting,
  ) {}

  async findBySupplier(
    supplierId: string,
    companyId: string,
    limit: number,
    offset: number,
  ): Promise<SupplierLedgerEntry[]> {
    return this.inner.findBySupplier(supplierId, companyId, limit, offset);
  }

  async countBySupplier(supplierId: string, companyId: string): Promise<number> {
    return this.inner.countBySupplier(supplierId, companyId);
  }

  async append(entry: SupplierLedgerEntry): Promise<void> {
    let posted: LedgerPostingResult | null = null;
    if (entry.eventType === 'credit_note') {
      posted = await this.ledger.postPurchaseReturn(
        creditNoteToReturnPosting(entry, this.taxPiasters, this.branchId),
      );
    }
    if (entry.eventType === 'payment') {
      posted = await this.ledger.postSupplierPayment(supplierPaymentToPosting(entry));
    }
    try {
      await this.inner.append(entry);
    } catch (error) {
      if (posted?.posted && posted.entryId && this.undo) {
        try {
          await this.undo.execute({
            companyId: entry.companyId,
            entryId: posted.entryId,
            reason: `رفض تسجيل حركة المورد ${entry.id}`,
          });
        } catch (undoError) {
          throw new Error(
            `The supplier row was refused and its posting ${posted.entryId} could not be undone: ${(undoError as Error).message}`,
          );
        }
      }
      throw error;
    }
  }
}

/** The posting result a route can hand back, so the caller sees what it posted. */
export type { LedgerPostingResult };
