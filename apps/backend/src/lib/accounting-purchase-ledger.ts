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
  PurchasePostingInput,
  PurchaseReturnPostingInput,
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
  ) {}

  async findById(id: string): Promise<SupplierInvoice | null> {
    return this.inner.findById(id);
  }

  async findByPurchaseOrder(purchaseOrderId: string): Promise<SupplierInvoice[]> {
    return this.inner.findByPurchaseOrder(purchaseOrderId);
  }

  async save(invoice: SupplierInvoice): Promise<void> {
    const purchaseOrder = await this.purchaseOrders.findById(invoice.purchaseOrderId, invoice.companyId);
    await this.ledger.postPurchase(invoiceToPurchasePosting(invoice, purchaseOrder));
    await this.inner.save(invoice);
  }
}

/**
 * The supplier ledger that also posts a credit note as a purchase return.
 *
 * Only a credit note posts: a payment is a movement of money the payment voucher
 * path owns, and a plain adjustment is not a return. The tax the note states is
 * given per request, because the note is the only thing that knows it.
 */
export class LedgerPostingSupplierLedgerRepository implements SupplierLedgerEntryRepository {
  constructor(
    private readonly inner: SupplierLedgerEntryRepository,
    private readonly ledger: PurchaseLedgerPort,
    private readonly taxPiasters: number,
    /** The branch the return belongs to, so the branch report shows it. */
    private readonly branchId: string | null = null,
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
    if (entry.eventType === 'credit_note') {
      await this.ledger.postPurchaseReturn(
        creditNoteToReturnPosting(entry, this.taxPiasters, this.branchId),
      );
    }
    await this.inner.append(entry);
  }
}

/** The posting result a route can hand back, so the caller sees what it posted. */
export type { LedgerPostingResult };
