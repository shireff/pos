import type { Account } from '../entities/account';
import type { JournalEntry } from '../entities/journal-entry';
import type { JournalSourceType } from '../value-objects';

export interface CashBookLine {
  entryId: string;
  entryNumber: string;
  occurredAt: string;
  sourceType: JournalSourceType;
  sourceId: string;
  sourceReference: string | null;
  memo: string;
  inPiasters: number;
  outPiasters: number;
  /** Balance in the drawer after this movement. */
  runningPiasters: number;
}

export interface CashBook {
  accountId: string;
  accountCode: string;
  accountName: string;
  from: string;
  to: string;
  openingPiasters: number;
  totalInPiasters: number;
  totalOutPiasters: number;
  closingPiasters: number;
  lines: CashBookLine[];
}

/**
 * دفتر الخزينة: what moved through one drawer, in order, with the balance after
 * each movement.
 *
 * This is the report that settles the cashier's count. Expected cash at any moment
 * is opening float plus what the book says came in, minus what the book says went
 * out through payment vouchers, and the count is compared with that number rather
 * than with a memory of the shift.
 */
export class CashBookService {
  public static build(input: {
    account: Account;
    entries: readonly JournalEntry[];
    from: string;
    to: string;
  }): CashBook {
    const fromMs = Date.parse(input.from);
    const toMs = Date.parse(input.to);

    let openingPiasters = 0;
    const inPeriod: Array<{ entry: JournalEntry; debit: number; credit: number; at: number }> = [];

    for (const entry of input.entries) {
      const at = Date.parse(entry.occurredAt);
      if (Number.isNaN(at) || at > toMs) continue;
      let debit = 0;
      let credit = 0;
      for (const line of entry.lines) {
        if (line.accountId !== input.account.id) continue;
        debit += line.debitPiasters;
        credit += line.creditPiasters;
      }
      if (debit === 0 && credit === 0) continue;
      if (at < fromMs) {
        openingPiasters += debit - credit;
      } else {
        inPeriod.push({ entry, debit, credit, at });
      }
    }

    inPeriod.sort((a, b) => a.at - b.at || a.entry.entryNumber.localeCompare(b.entry.entryNumber));

    let running = openingPiasters;
    let totalIn = 0;
    let totalOut = 0;
    const lines: CashBookLine[] = inPeriod.map((item) => {
      running += item.debit - item.credit;
      totalIn += item.debit;
      totalOut += item.credit;
      return {
        entryId: item.entry.id,
        entryNumber: item.entry.entryNumber,
        occurredAt: item.entry.occurredAt,
        sourceType: item.entry.sourceType,
        sourceId: item.entry.sourceId,
        sourceReference: item.entry.sourceReference,
        memo: item.entry.memo,
        inPiasters: item.debit,
        outPiasters: item.credit,
        runningPiasters: running,
      };
    });

    return {
      accountId: input.account.id,
      accountCode: input.account.code,
      accountName: input.account.name,
      from: input.from,
      to: input.to,
      openingPiasters,
      totalInPiasters: totalIn,
      totalOutPiasters: totalOut,
      closingPiasters: running,
      lines,
    };
  }
}
