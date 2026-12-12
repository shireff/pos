import {
  ChartOfAccounts,
  PurchasePosting,
  PurchaseReturnPosting,
  SupplierPaymentPosting,
} from '@packages/domain-accounting';
import type { AccountRepository, AccountingClock, JournalEntryRepository } from '../ports';
import { SYSTEM_CLOCK } from '../ports';
import { PostLedgerEntry } from './post-ledger-entry';

export interface LedgerPostingResult {
  posted: boolean;
  entryId: string | null;
  entryNumber: string | null;
}

/**
 * A supplier invoice reaching the books.
 *
 * The invoice is the document that says what the goods cost and what tax came with
 * them, so it is what posts: stock and input tax are debits, the supplier is owed
 * the gross, and whatever was paid at the counter leaves the drawer. Idempotent on
 * the invoice's own id, so a retried request posts nothing new.
 */
export interface PurchasePostingInput {
  companyId: string;
  branchId: string | null;
  invoiceId: string;
  invoiceNumber: string | null;
  occurredAt: string;
  netPiasters: number;
  taxPiasters: number;
  totalPiasters: number;
  /** Paid at the counter; the rest goes on the supplier's account. */
  paidPiasters: number;
  createdByUserId?: string | null;
}

/** A credit note from a supplier: the goods went back and the tax came back off. */
export interface PurchaseReturnPostingInput {
  companyId: string;
  branchId: string | null;
  creditNoteId: string;
  reference: string | null;
  occurredAt: string;
  netPiasters: number;
  taxPiasters: number;
  totalPiasters: number;
  reason: string;
  createdByUserId?: string | null;
}

/** Money leaving to a supplier: the gross settled, and the parts it was made of. */
export interface SupplierPaymentPostingInput {
  companyId: string;
  branchId: string | null;
  paymentId: string;
  reference: string | null;
  occurredAt: string;
  grossSettledPiasters: number;
  paidPiasters: number;
  withheldTaxPiasters: number;
  discountPiasters: number;
  createdByUserId?: string | null;
}

/**
 * The port the purchasing write path calls.
 *
 * Both directions go through one port because they are one story: goods in, goods
 * back out. A shop that can only post the first is a shop whose supplier balance
 * never comes down.
 */
export interface PurchaseLedgerPort {
  postPurchase(input: PurchasePostingInput): Promise<LedgerPostingResult>;
  postPurchaseReturn(input: PurchaseReturnPostingInput): Promise<LedgerPostingResult>;
  postSupplierPayment(input: SupplierPaymentPostingInput): Promise<LedgerPostingResult>;
}

/**
 * Posts a supplier invoice and a supplier credit note.
 *
 * The lines are built by the domain posting map; this class only loads the chart,
 * skips a document that is already in the book, and writes through PostLedgerEntry so
 * a purchase takes its number from the same series as everything else.
 */
export class PostPurchaseToLedger implements PurchaseLedgerPort {
  private readonly postEntry: PostLedgerEntry;

  constructor(
    private readonly accounts: AccountRepository,
    entries: JournalEntryRepository,
    clock: AccountingClock = SYSTEM_CLOCK,
  ) {
    this.postEntry = new PostLedgerEntry(entries, clock);
  }

  public async postPurchase(input: PurchasePostingInput): Promise<LedgerPostingResult> {
    const chart = ChartOfAccounts.of(await this.accounts.findByCompany(input.companyId));
    const lines = PurchasePosting.lines(
      {
        branchId: input.branchId ?? '',
        purchaseId: input.invoiceId,
        netPiasters: input.netPiasters,
        taxPiasters: input.taxPiasters,
        totalPiasters: input.totalPiasters,
        paidPiasters: input.paidPiasters,
        reference: input.invoiceNumber,
      },
      chart,
    );
    return this.postEntry.execute({
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'purchase',
      sourceId: input.invoiceId,
      sourceReference: input.invoiceNumber,
      occurredAt: input.occurredAt,
      memo: input.invoiceNumber ? `مشتريات ${input.invoiceNumber}` : `مشتريات ${input.invoiceId}`,
      lines,
      createdByUserId: input.createdByUserId ?? null,
    });
  }

  public async postSupplierPayment(input: SupplierPaymentPostingInput): Promise<LedgerPostingResult> {
    const chart = ChartOfAccounts.of(await this.accounts.findByCompany(input.companyId));
    const reference = input.reference ?? input.paymentId;
    const lines = SupplierPaymentPosting.lines(
      {
        branchId: input.branchId ?? '',
        invoicePiasters: input.grossSettledPiasters,
        paidPiasters: input.paidPiasters,
        withheldPiasters: input.withheldTaxPiasters,
        discountPiasters: input.discountPiasters,
        reference,
      },
      chart,
    );
    return this.postEntry.execute({
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'supplier_payment',
      sourceId: input.paymentId,
      sourceReference: input.reference,
      occurredAt: input.occurredAt,
      memo: `سداد مورد (${reference})`,
      lines,
      createdByUserId: input.createdByUserId ?? null,
    });
  }

  public async postPurchaseReturn(input: PurchaseReturnPostingInput): Promise<LedgerPostingResult> {
    const chart = ChartOfAccounts.of(await this.accounts.findByCompany(input.companyId));
    const reference = input.reference ?? input.creditNoteId;
    const lines = PurchaseReturnPosting.lines(
      {
        netPiasters: input.netPiasters,
        taxPiasters: input.taxPiasters,
        totalPiasters: input.totalPiasters,
        reference,
      },
      chart,
    );
    return this.postEntry.execute({
      companyId: input.companyId,
      branchId: input.branchId,
      sourceType: 'purchase_return',
      sourceId: input.creditNoteId,
      sourceReference: input.reference,
      occurredAt: input.occurredAt,
      memo: `مردود مشتريات (${reference}): ${input.reason}`,
      lines,
      createdByUserId: input.createdByUserId ?? null,
    });
  }
}
