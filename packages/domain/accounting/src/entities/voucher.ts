import { Identifier } from '@packages/shared-kernel';
import { AccountingError } from '../errors';
import { assertPiasters } from '../guards';
import type { VoucherKind, VoucherStatus } from '../value-objects';

export interface VoucherProps {
  id: string;
  companyId: string;
  branchId: string;
  kind: VoucherKind;
  /** The number a person reads and writes on the paper: RV-000123. */
  seriesNumber: string;
  seriesValue: number;
  occurredAt: string;
  /** Who the money came from, or went to, in the words on the paper. */
  partyName: string;
  amountPiasters: number;
  /** The drawer or bank the money moved through. */
  cashAccountId: string;
  /** The other side: what the money was for. */
  contraAccountId: string;
  expenseCategoryId: string | null;
  description: string;
  status: VoucherStatus;
  createdByUserId: string;
  /** The person who authorised the movement. Never blank: a voucher is a signature. */
  approvedByUserId: string;
  journalEntryId: string;
  reversesVoucherId: string | null;
  reversalReason: string | null;
  reversedByVoucherId: string | null;
  createdAt: string;
}

/**
 * A receipt or a payment voucher (سند قبض / سند صرف).
 *
 * The voucher is the paper and the journal entry is the posting; both exist, and
 * the voucher carries the entry's id so the paper can always be traced to the
 * book. A posted voucher is never edited or deleted: it is reversed by a contra
 * voucher that names it, which is why reversing one asks for a reason.
 */
export class Voucher {
  public readonly id: string;
  public readonly companyId: string;
  public readonly branchId: string;
  public readonly kind: VoucherKind;
  public readonly seriesNumber: string;
  public readonly seriesValue: number;
  public readonly occurredAt: string;
  public readonly partyName: string;
  public readonly amountPiasters: number;
  public readonly cashAccountId: string;
  public readonly contraAccountId: string;
  public readonly expenseCategoryId: string | null;
  public readonly description: string;
  public readonly createdByUserId: string;
  public readonly approvedByUserId: string;
  public readonly journalEntryId: string;
  public readonly reversesVoucherId: string | null;
  public readonly reversalReason: string | null;
  public readonly createdAt: string;
  private _status: VoucherStatus;
  private _reversedByVoucherId: string | null;

  private constructor(props: VoucherProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.branchId = props.branchId;
    this.kind = props.kind;
    this.seriesNumber = props.seriesNumber;
    this.seriesValue = props.seriesValue;
    this.occurredAt = props.occurredAt;
    this.partyName = props.partyName;
    this.amountPiasters = props.amountPiasters;
    this.cashAccountId = props.cashAccountId;
    this.contraAccountId = props.contraAccountId;
    this.expenseCategoryId = props.expenseCategoryId;
    this.description = props.description;
    this._status = props.status;
    this.createdByUserId = props.createdByUserId;
    this.approvedByUserId = props.approvedByUserId;
    this.journalEntryId = props.journalEntryId;
    this.reversesVoucherId = props.reversesVoucherId;
    this.reversalReason = props.reversalReason;
    this._reversedByVoucherId = props.reversedByVoucherId;
    this.createdAt = props.createdAt;
  }

  public static issue(input: {
    id?: string;
    companyId: string;
    branchId: string;
    kind: VoucherKind;
    seriesNumber: string;
    seriesValue: number;
    occurredAt: string;
    partyName: string;
    amountPiasters: number;
    cashAccountId: string;
    contraAccountId: string;
    expenseCategoryId?: string | null;
    description: string;
    createdByUserId: string;
    approvedByUserId: string;
    journalEntryId: string;
    reversesVoucherId?: string | null;
    reversalReason?: string | null;
    now?: string;
  }): Voucher {
    assertPiasters(input.amountPiasters, 'amountPiasters');
    if (input.amountPiasters <= 0) {
      throw new AccountingError(
        'VOUCHER_AMOUNT_INVALID',
        'A voucher moves a real amount: zero is not a voucher, it is a note.',
        { amountPiasters: input.amountPiasters },
      );
    }
    const partyName = input.partyName.trim();
    if (partyName === '') {
      throw new AccountingError(
        'VOUCHER_PARTY_REQUIRED',
        'A voucher names who the money came from or went to.',
      );
    }
    const approvedBy = input.approvedByUserId.trim();
    if (approvedBy === '') {
      throw new AccountingError(
        'VOUCHER_APPROVER_REQUIRED',
        'A voucher records who approved it. Without a name it is an anonymous movement of money.',
      );
    }
    if (input.cashAccountId === input.contraAccountId) {
      throw new AccountingError(
        'VOUCHER_ACCOUNTS_SAME',
        'A voucher needs two different accounts: the drawer the money moved through and what it was for.',
      );
    }
    const now = input.now ?? new Date().toISOString();
    return new Voucher({
      id: input.id ?? Identifier.generate(),
      companyId: input.companyId,
      branchId: input.branchId,
      kind: input.kind,
      seriesNumber: input.seriesNumber,
      seriesValue: input.seriesValue,
      occurredAt: input.occurredAt,
      partyName,
      amountPiasters: input.amountPiasters,
      cashAccountId: input.cashAccountId,
      contraAccountId: input.contraAccountId,
      expenseCategoryId: input.expenseCategoryId ?? null,
      description: input.description.trim(),
      status: 'posted',
      createdByUserId: input.createdByUserId,
      approvedByUserId: approvedBy,
      journalEntryId: input.journalEntryId,
      reversesVoucherId: input.reversesVoucherId ?? null,
      reversalReason: input.reversalReason ?? null,
      reversedByVoucherId: null,
      createdAt: now,
    });
  }

  public static reconstitute(props: VoucherProps): Voucher {
    return new Voucher(props);
  }

  public get status(): VoucherStatus {
    return this._status;
  }

  public get reversedByVoucherId(): string | null {
    return this._reversedByVoucherId;
  }

  public get isReversal(): boolean {
    return this.reversesVoucherId !== null;
  }

  public markReversedBy(voucherId: string): void {
    if (this._status === 'reversed' && this._reversedByVoucherId !== voucherId) {
      throw new AccountingError(
        'VOUCHER_ALREADY_REVERSED',
        `Voucher ${this.seriesNumber} has already been reversed by ${this._reversedByVoucherId}.`,
        { voucherId: this.id },
      );
    }
    this._status = 'reversed';
    this._reversedByVoucherId = voucherId;
  }

  public toProps(): VoucherProps {
    return {
      id: this.id,
      companyId: this.companyId,
      branchId: this.branchId,
      kind: this.kind,
      seriesNumber: this.seriesNumber,
      seriesValue: this.seriesValue,
      occurredAt: this.occurredAt,
      partyName: this.partyName,
      amountPiasters: this.amountPiasters,
      cashAccountId: this.cashAccountId,
      contraAccountId: this.contraAccountId,
      expenseCategoryId: this.expenseCategoryId,
      description: this.description,
      status: this._status,
      createdByUserId: this.createdByUserId,
      approvedByUserId: this.approvedByUserId,
      journalEntryId: this.journalEntryId,
      reversesVoucherId: this.reversesVoucherId,
      reversalReason: this.reversalReason,
      reversedByVoucherId: this._reversedByVoucherId,
      createdAt: this.createdAt,
    };
  }
}
