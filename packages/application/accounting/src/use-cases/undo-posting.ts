import { JournalEntry } from '@packages/domain-accounting';
import type { AccountingClock, JournalEntryRepository } from '../ports';
import { SYSTEM_CLOCK } from '../ports';

export interface UndoPostingInput {
  companyId: string;
  /** The entry the posting wrote, before its document was refused. */
  entryId: string;
  /** Why it is being undone, in words. It travels in the memo. */
  reason: string;
}

export interface UndoPostingResult {
  undone: boolean;
  /** The contra entry, or null when there was nothing to undo. */
  contraEntryId: string | null;
}

/**
 * Undoes a posting whose document was never written.
 *
 * The decorators post before they write, so a document in the database always has its
 * ledger line. That leaves the mirror image: a ledger line must never exist without
 * its document. When the write is refused, this writes the contra entry and marks the
 * original reversed, so the book nets to zero and both rows stay readable with the
 * reason on them.
 *
 * It is idempotent: an entry already reversed is left alone and its contra returned,
 * so a retry cannot reverse the same posting twice.
 */
export class UndoPosting {
  constructor(
    private readonly entries: JournalEntryRepository,
    private readonly clock: AccountingClock = SYSTEM_CLOCK,
  ) {}

  public async execute(input: UndoPostingInput): Promise<UndoPostingResult> {
    const original = await this.entries.findById(input.entryId, input.companyId);
    if (!original) {
      return { undone: false, contraEntryId: null };
    }
    if (original.reversedByEntryId !== null) {
      return { undone: false, contraEntryId: original.reversedByEntryId };
    }
    const now = this.clock.now();
    const entryNumber = await this.entries.nextEntryNumber(input.companyId, now);
    const contra = JournalEntry.reversalOf(original, {
      entryNumber,
      reason: input.reason,
      occurredAt: now,
      sourceType: 'posting_reversal',
      now,
    });
    await this.entries.append(contra);
    await this.entries.markReversed(original.id, input.companyId, contra.id);
    return { undone: true, contraEntryId: contra.id };
  }
}
