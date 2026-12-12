import { JournalEntry, type JournalLine, type JournalSourceType } from '@packages/domain-accounting';
import type { AccountingClock, JournalEntryRepository } from '../ports';
import { SYSTEM_CLOCK } from '../ports';

export interface PostLedgerEntryInput {
  companyId: string;
  branchId: string | null;
  /** The document that caused this, and the key that makes posting it twice a no-op. */
  sourceType: JournalSourceType;
  sourceId: string;
  sourceReference?: string | null;
  occurredAt: string;
  memo: string;
  lines: readonly JournalLine[];
  createdByUserId?: string | null;
}

export interface PostLedgerEntryResult {
  posted: boolean;
  entryId: string | null;
  entryNumber: string | null;
}

/**
 * Writes a set of lines the domain has already built.
 *
 * The posting rules live in the domain services (a return, a purchase, a shift
 * float); this use case is the only thing that writes them, so every one of those
 * events takes a number from the same series and is idempotent on the document that
 * caused it. A retried request posts nothing new; an event with no lines posts
 * nothing at all.
 */
export class PostLedgerEntry {
  constructor(
    private readonly entries: JournalEntryRepository,
    private readonly clock: AccountingClock = SYSTEM_CLOCK,
  ) {}

  public async execute(input: PostLedgerEntryInput): Promise<PostLedgerEntryResult> {
    const already = await this.entries.findBySource(input.companyId, input.sourceType, input.sourceId);
    if (already) {
      return { posted: false, entryId: already.id, entryNumber: already.entryNumber };
    }
    if (input.lines.length === 0) {
      return { posted: false, entryId: null, entryNumber: null };
    }
    const entryNumber = await this.entries.nextEntryNumber(input.companyId, input.occurredAt);
    const entry = JournalEntry.post({
      companyId: input.companyId,
      branchId: input.branchId,
      entryNumber,
      occurredAt: input.occurredAt,
      memo: input.memo,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceReference: input.sourceReference ?? null,
      lines: [...input.lines],
      createdByUserId: input.createdByUserId ?? null,
      now: this.clock.now(),
    });
    await this.entries.append(entry);
    return { posted: true, entryId: entry.id, entryNumber: entry.entryNumber };
  }
}
