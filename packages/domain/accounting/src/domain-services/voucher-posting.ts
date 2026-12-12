import { ChartOfAccounts } from '../aggregates/chart-of-accounts';
import { JournalLine, type VoucherKind } from '../value-objects';

export interface VoucherPostingInput {
  kind: VoucherKind;
  amountPiasters: number;
  /** The drawer or bank the money moved through. */
  cashAccountId: string;
  /** What the money was for, or where it came from. */
  contraAccountId: string;
  partyName: string;
  description: string;
}

/**
 * The two lines a voucher posts.
 *
 * A receipt debits the drawer and credits where the money came from; a payment
 * debits what it was for and credits the drawer. Both lines name the party in
 * words, because a book that says "supplies 500" without saying who was paid is a
 * book the owner cannot check.
 */
export class VoucherPosting {
  public static lines(input: VoucherPostingInput, chart: ChartOfAccounts): JournalLine[] {
    const cash = chart.requirePostable(input.cashAccountId);
    const contra = chart.requirePostable(input.contraAccountId);
    const description = `${input.partyName}: ${input.description}`.trim();

    if (input.kind === 'receipt') {
      return [
        JournalLine.debit({
          accountId: cash.id,
          accountCode: cash.code,
          accountName: cash.name,
          amountPiasters: input.amountPiasters,
          description,
        }),
        JournalLine.credit({
          accountId: contra.id,
          accountCode: contra.code,
          accountName: contra.name,
          amountPiasters: input.amountPiasters,
          description,
        }),
      ];
    }
    return [
      JournalLine.debit({
        accountId: contra.id,
        accountCode: contra.code,
        accountName: contra.name,
        amountPiasters: input.amountPiasters,
        description,
      }),
      JournalLine.credit({
        accountId: cash.id,
        accountCode: cash.code,
        accountName: cash.name,
        amountPiasters: input.amountPiasters,
        description,
      }),
    ];
  }
}
