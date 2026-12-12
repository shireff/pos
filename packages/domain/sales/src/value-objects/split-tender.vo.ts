import { Result } from '@packages/shared-kernel';
import { TenderType } from '../value-objects';

export interface TenderInput {
  tenderType: TenderType;
  amountPiasters: number;
}

export interface SplitTenderProps {
  tenders: TenderInput[];
  totalAmountPiasters: number;
}

/**
 * A set of tenders settling one amount due.
 *
 * The customer must tender at least the amount due, and only cash may go over
 * it: cash beyond the total is change the cashier hands back, while a card or
 * wallet charge beyond the total is money taken from the customer that the shop
 * cannot return through the same rail.
 */
export class SplitTender {
  public readonly tenders: TenderInput[];
  public readonly totalAmountPiasters: number;

  private constructor(props: SplitTenderProps) {
    if (props.tenders.length === 0) {
      throw new Error('SplitTender must contain at least one tender');
    }
    for (const t of props.tenders) {
      if (t.amountPiasters <= 0) {
        throw new Error(`Tender amount must be positive for ${t.tenderType}`);
      }
    }
    const nonCashSum = props.tenders
      .filter((t) => t.tenderType !== 'cash')
      .reduce((acc, t) => acc + t.amountPiasters, 0);
    if (nonCashSum > props.totalAmountPiasters) {
      throw new Error(
        `Non-cash tender (${nonCashSum} piasters) cannot exceed the total amount (${props.totalAmountPiasters} piasters); only cash may be over-tendered`,
      );
    }
    const sum = props.tenders.reduce((acc, t) => acc + t.amountPiasters, 0);
    if (sum < props.totalAmountPiasters) {
      throw new Error(
        `Tender sum (${sum} piasters) is short of the total amount (${props.totalAmountPiasters} piasters)`,
      );
    }
    this.tenders = props.tenders;
    this.totalAmountPiasters = props.totalAmountPiasters;
  }

  /** Everything the customer handed over, change included. */
  public get tenderedPiasters(): number {
    return this.tenders.reduce((acc, t) => acc + t.amountPiasters, 0);
  }

  /** What the cashier hands back. Zero for an exact tender. */
  public get changePiasters(): number {
    return Math.max(0, this.tenderedPiasters - this.totalAmountPiasters);
  }

  public static create(props: SplitTenderProps): SplitTender {
    return new SplitTender(props);
  }

  public static reconstitute(props: SplitTenderProps): SplitTender {
    return new SplitTender(props);
  }

  public static validate(
    tenders: TenderInput[],
    totalAmountPiasters: number,
  ): Result<void, string> {
    if (tenders.length === 0) {
      return Result.fail('At least one tender is required');
    }
    const invalid = tenders.find((t) => t.amountPiasters <= 0);
    if (invalid) {
      return Result.fail(`Tender amount must be positive for ${invalid.tenderType}`);
    }
    const nonCashSum = tenders
      .filter((t) => t.tenderType !== 'cash')
      .reduce((acc, t) => acc + t.amountPiasters, 0);
    if (nonCashSum > totalAmountPiasters) {
      return Result.fail(
        `Non-cash tender (${nonCashSum} piasters) cannot exceed the total amount (${totalAmountPiasters} piasters); only cash may be over-tendered`,
      );
    }
    const sum = tenders.reduce((acc, t) => acc + t.amountPiasters, 0);
    if (sum < totalAmountPiasters) {
      return Result.fail(
        `Tender sum (${sum} piasters) is short of the total amount (${totalAmountPiasters} piasters)`,
      );
    }
    return Result.ok(undefined);
  }
}
