import { Identifier } from '@packages/shared-kernel';
import { AccountingError } from '../errors';
import {
  JournalLine,
  type JournalLineProps,
  type JournalSourceType,
} from '../value-objects';

export interface JournalEntryProps {
  id: string;
  companyId: string;
  branchId: string | null;
  /** The number the book reads, from the company's own series. */
  entryNumber: string;
  occurredAt: string;
  postedAt: string;
  memo: string;
  sourceType: JournalSourceType;
  sourceId: string;
  /** What a person can look up: an invoice number, a voucher number. */
  sourceReference: string | null;
  lines: JournalLineProps[];
  reversesEntryId: string | null;
  reversedByEntryId: string | null;
  createdByUserId: string | null;
}

/**
 * One balanced posting.
 *
 * The entry is the atom of the book: it is written once, and the only field that
 * ever changes afterwards is the pointer to the entry that reversed it. There is
 * no edit path and no delete path, on purpose. A wrong entry is corrected by its
 * contra, so the mistake and the correction both stay readable.
 */
export class JournalEntry {
  public readonly id: string;
  public readonly companyId: string;
  public readonly branchId: string | null;
  public readonly entryNumber: string;
  public readonly occurredAt: string;
  public readonly postedAt: string;
  public readonly memo: string;
  public readonly sourceType: JournalSourceType;
  public readonly sourceId: string;
  public readonly sourceReference: string | null;
  public readonly reversesEntryId: string | null;
  public readonly createdByUserId: string | null;
  private readonly _lines: JournalLine[];
  private _reversedByEntryId: string | null;

  private constructor(props: JournalEntryProps, lines: JournalLine[]) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.branchId = props.branchId;
    this.entryNumber = props.entryNumber;
    this.occurredAt = props.occurredAt;
    this.postedAt = props.postedAt;
    this.memo = props.memo;
    this.sourceType = props.sourceType;
    this.sourceId = props.sourceId;
    this.sourceReference = props.sourceReference;
    this.reversesEntryId = props.reversesEntryId;
    this.createdByUserId = props.createdByUserId;
    this._lines = lines;
    this._reversedByEntryId = props.reversedByEntryId;
  }

  /**
   * Writes a new entry.
   *
   * The balance check lives here, not in a report and not in the screen: an entry
   * that does not balance cannot be constructed, so no caller can post one and no
   * later reader has to wonder whether the book was checked.
   */
  public static post(input: {
    id?: string;
    companyId: string;
    branchId?: string | null;
    entryNumber: string;
    occurredAt: string;
    memo: string;
    sourceType: JournalSourceType;
    sourceId: string;
    sourceReference?: string | null;
    lines: JournalLine[];
    reversesEntryId?: string | null;
    createdByUserId?: string | null;
    now?: string;
  }): JournalEntry {
    if (input.lines.length < 2) {
      throw new AccountingError(
        'ENTRY_LINES_TOO_FEW',
        'An entry needs at least two lines: money that appears somewhere has to leave somewhere else.',
        { lines: input.lines.length },
      );
    }
    const memo = input.memo.trim();
    if (memo === '') {
      throw new AccountingError('ENTRY_MEMO_REQUIRED', 'An entry needs a memo saying what it records.');
    }
    if (input.sourceId.trim() === '') {
      throw new AccountingError(
        'ENTRY_MEMO_REQUIRED',
        'An entry has to name the document it came from, so it can be traced back.',
      );
    }
    const totalDebits = input.lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const totalCredits = input.lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    if (totalDebits !== totalCredits) {
      throw new AccountingError(
        'ENTRY_UNBALANCED',
        `This entry does not balance: ${totalDebits} piasters debited against ${totalCredits} credited, a difference of ${totalDebits - totalCredits} piasters. A posting is never rounded into place.`,
        { totalDebits, totalCredits, difference: totalDebits - totalCredits },
      );
    }
    const now = input.now ?? new Date().toISOString();
    return new JournalEntry(
      {
        id: input.id ?? Identifier.generate(),
        companyId: input.companyId,
        branchId: input.branchId ?? null,
        entryNumber: input.entryNumber,
        occurredAt: input.occurredAt,
        postedAt: now,
        memo,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceReference: input.sourceReference ?? null,
        reversesEntryId: input.reversesEntryId ?? null,
        reversedByEntryId: null,
        createdByUserId: input.createdByUserId ?? null,
        lines: input.lines.map((line) => line.toProps()),
      },
      input.lines,
    );
  }

  public static reconstitute(props: JournalEntryProps): JournalEntry {
    const lines = props.lines.map((line) => JournalLine.reconstitute(line));
    const totalDebits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const totalCredits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    if (totalDebits !== totalCredits) {
      throw new AccountingError(
        'ENTRY_UNBALANCED',
        `Stored entry ${props.entryNumber} does not balance (${totalDebits} vs ${totalCredits}). The book is damaged and this is not a display problem.`,
        { entryNumber: props.entryNumber, totalDebits, totalCredits },
      );
    }
    return new JournalEntry(props, lines);
  }

  /**
   * The contra entry that undoes this one.
   *
   * Every line flips side and keeps its account, so the reversal is readable
   * against the original line by line. The reason is required and travels in the
   * memo: a reversal with no reason is a deletion wearing a disguise.
   */
  public static reversalOf(
    original: JournalEntry,
    input: {
      entryNumber: string;
      reason: string;
      occurredAt?: string;
      createdByUserId?: string | null;
      id?: string;
      now?: string;
      /** What the contra entry is, so the book says why it exists. */
      sourceType?: JournalSourceType;
    },
  ): JournalEntry {
    if (original._reversedByEntryId !== null) {
      throw new AccountingError(
        'ENTRY_ALREADY_REVERSED',
        `Entry ${original.entryNumber} has already been reversed by ${original._reversedByEntryId}.`,
        { entryId: original.id },
      );
    }
    const reason = input.reason.trim();
    if (reason === '') {
      throw new AccountingError('VOUCHER_REASON_REQUIRED', 'A reversal needs a reason, in words.');
    }
    const lines = original._lines.map((line) =>
      JournalLine.create({
        accountId: line.accountId,
        accountCode: line.accountCode,
        accountName: line.accountName,
        debitPiasters: line.creditPiasters,
        creditPiasters: line.debitPiasters,
        description: line.description,
      }),
    );
    return JournalEntry.post({
      id: input.id,
      companyId: original.companyId,
      branchId: original.branchId,
      entryNumber: input.entryNumber,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      memo: `عكس القيد ${original.entryNumber}: ${reason}`,
      sourceType: input.sourceType ?? 'sale_reversal',
      sourceId: original.sourceId,
      sourceReference: original.sourceReference,
      lines,
      reversesEntryId: original.id,
      createdByUserId: input.createdByUserId ?? null,
      now: input.now,
    });
  }

  public get lines(): readonly JournalLine[] {
    return this._lines;
  }

  public get reversedByEntryId(): string | null {
    return this._reversedByEntryId;
  }

  public get totalDebits(): number {
    return this._lines.reduce((sum, line) => sum + line.debitPiasters, 0);
  }

  public get totalCredits(): number {
    return this._lines.reduce((sum, line) => sum + line.creditPiasters, 0);
  }

  /** Marks the pointer only. The amounts and the lines are never touched. */
  public markReversedBy(entryId: string): void {
    if (this._reversedByEntryId !== null && this._reversedByEntryId !== entryId) {
      throw new AccountingError(
        'ENTRY_ALREADY_REVERSED',
        `Entry ${this.entryNumber} has already been reversed by ${this._reversedByEntryId}.`,
        { entryId: this.id },
      );
    }
    this._reversedByEntryId = entryId;
  }

  public toProps(): JournalEntryProps {
    return {
      id: this.id,
      companyId: this.companyId,
      branchId: this.branchId,
      entryNumber: this.entryNumber,
      occurredAt: this.occurredAt,
      postedAt: this.postedAt,
      memo: this.memo,
      sourceType: this.sourceType,
      sourceId: this.sourceId,
      sourceReference: this.sourceReference,
      lines: this._lines.map((line) => line.toProps()),
      reversesEntryId: this.reversesEntryId,
      reversedByEntryId: this._reversedByEntryId,
      createdByUserId: this.createdByUserId,
    };
  }
}
