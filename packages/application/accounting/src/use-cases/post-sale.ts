import {
  ChartOfAccounts,
  JournalEntry,
  SalePosting,
  type SalePostingInput,
} from '@packages/domain-accounting';
import type { AccountRepository, AccountingClock, JournalEntryRepository } from '../ports';
import { SYSTEM_CLOCK } from '../ports';

export interface SalePostingResult {
  /** False when the sale was already in the book: posting is idempotent per sale. */
  posted: boolean;
  entryId: string | null;
  entryNumber: string | null;
  /** What the ledger put in the drawer, which is what the shift will count. */
  cashAppliedPiasters: number;
}

/**
 * The port the sale write path calls.
 *
 * It takes the sale as plain figures rather than an Order, so the ledger depends
 * on what a sale means (totals, tenders, change) and not on the sales package's
 * object graph. The adapter in the API maps one to the other once.
 */
export interface SaleLedgerPort {
  post(sale: SalePostingInput): Promise<SalePostingResult>;
}

/**
 * Posts a completed sale.
 *
 * Idempotent on the order's own id: a till that retries after a dropped response
 * must not post the same sale twice, and a sale replayed from the sync queue must
 * not create a second entry. The entry is written before the caller returns, so a
 * sale that completed has its ledger line by the time the receipt prints.
 */
export class PostSaleToLedger implements SaleLedgerPort {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly entries: JournalEntryRepository,
    private readonly clock: AccountingClock = SYSTEM_CLOCK,
  ) {}

  public async post(sale: SalePostingInput): Promise<SalePostingResult> {
    const already = await this.entries.findBySource(sale.companyId, 'sale', sale.orderId);
    if (already) {
      return {
        posted: false,
        entryId: already.id,
        entryNumber: already.entryNumber,
        cashAppliedPiasters: SalePosting.cashAppliedPiasters(sale),
      };
    }

    const chart = ChartOfAccounts.of(await this.accounts.findByCompany(sale.companyId));
    const lines = SalePosting.lines(sale, chart);

    // A giveaway with no cost moves no money: there is nothing to post, and an
    // entry with no lines would be a lie about a document that exists.
    if (lines.length === 0) {
      return { posted: false, entryId: null, entryNumber: null, cashAppliedPiasters: 0 };
    }

    const entryNumber = await this.entries.nextEntryNumber(sale.companyId, sale.occurredAt);
    const entry = JournalEntry.post({
      companyId: sale.companyId,
      branchId: sale.branchId,
      entryNumber,
      occurredAt: sale.occurredAt,
      memo: SalePosting.memo(sale),
      sourceType: 'sale',
      sourceId: sale.orderId,
      sourceReference: sale.invoiceNumber,
      lines,
      createdByUserId: sale.cashierId,
      now: this.clock.now(),
    });
    await this.entries.append(entry);

    return {
      posted: true,
      entryId: entry.id,
      entryNumber: entry.entryNumber,
      cashAppliedPiasters: SalePosting.cashAppliedPiasters(sale),
    };
  }
}
