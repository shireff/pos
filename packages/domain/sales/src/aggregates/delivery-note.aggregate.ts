import { Identifier } from '@packages/shared-kernel';

/**
 * A delivery note: goods that have left the shop before the invoice exists.
 *
 * A wholesaler does not sell over a counter. He loads a van, the customer signs,
 * and the invoice follows - sometimes the same evening, sometimes at the end of
 * the month when the price list is agreed. Until now the product had no way to
 * say that: the sale was the only document, and it moved stock and posted
 * revenue in the same breath. So a wholesaler either invoiced goods that had not
 * left, or left them in stock after they had gone.
 *
 * The rule this document keeps: goods leave once, and they are invoiced once.
 * What it deliberately does not do is post anything itself - the posting belongs
 * with the movement, in the same transaction, or stock leaves and the ledger
 * never notices.
 */
export type DeliveryNoteStatus = 'draft' | 'issued' | 'invoiced' | 'cancelled';

export interface DeliveryNoteLine {
  productId: string;
  productVariantId: string;
  /** Quantity leaving the shop, in the product's own unit. */
  quantity: number;
  /** The price agreed for this delivery, in piasters. The invoice copies it. */
  unitPricePiasters: number;
}

export interface DeliveryNoteProps {
  id: string;
  companyId: string;
  branchId: string;
  warehouseId: string;
  customerId: string;
  /** The shop's own number for the note, printed on the paper the customer signs. */
  noteNumber: string;
  lines: DeliveryNoteLine[];
  status: DeliveryNoteStatus;
  issuedAt: string | null;
  /**
   * What the goods on this note cost, fixed when they left the shelf.
   *
   * The invoice that follows must clear exactly this from 118, so the number is
   * recorded by the note that posted it rather than recomputed later from a
   * stock valuation that has moved since.
   */
  costPiasters: number | null;
  invoiceOrderId: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export class DeliveryNoteError extends Error {
  constructor(
    public readonly code:
      | 'DELIVERY_NOTE_EMPTY'
      | 'DELIVERY_NOTE_QUANTITY_INVALID'
      | 'DELIVERY_NOTE_ALREADY_ISSUED'
      | 'DELIVERY_NOTE_NOT_ISSUED'
      | 'DELIVERY_NOTE_ALREADY_INVOICED'
      | 'DELIVERY_NOTE_CANCELLED'
      | 'DELIVERY_NOTE_COST_MISSING',
    message: string,
  ) {
    super(message);
    this.name = 'DeliveryNoteError';
  }
}

export class DeliveryNote {
  public readonly id: string;
  public readonly companyId: string;
  public readonly branchId: string;
  public readonly warehouseId: string;
  public readonly customerId: string;
  public readonly noteNumber: string;
  public readonly lines: readonly DeliveryNoteLine[];
  public readonly createdAt: string;
  private _status: DeliveryNoteStatus;
  private _issuedAt: string | null;
  private _costPiasters: number | null;
  private _invoiceOrderId: string | null;
  private _cancelledAt: string | null;

  private constructor(props: DeliveryNoteProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.branchId = props.branchId;
    this.warehouseId = props.warehouseId;
    this.customerId = props.customerId;
    this.noteNumber = props.noteNumber;
    this.lines = [...props.lines];
    this._status = props.status;
    this._issuedAt = props.issuedAt;
    this._costPiasters = props.costPiasters ?? null;
    this._invoiceOrderId = props.invoiceOrderId;
    this._cancelledAt = props.cancelledAt;
    this.createdAt = props.createdAt;
  }

  public get status(): DeliveryNoteStatus {
    return this._status;
  }

  public get issuedAt(): string | null {
    return this._issuedAt;
  }

  public get costPiasters(): number | null {
    return this._costPiasters;
  }

  public get invoiceOrderId(): string | null {
    return this._invoiceOrderId;
  }

  public get cancelledAt(): string | null {
    return this._cancelledAt;
  }

  public static create(props: {
    companyId: string;
    branchId: string;
    warehouseId: string;
    customerId: string;
    noteNumber: string;
    lines: readonly DeliveryNoteLine[];
  }): DeliveryNote {
    if (props.lines.length === 0) {
      throw new DeliveryNoteError('DELIVERY_NOTE_EMPTY', 'A delivery note with no lines moves nothing.');
    }
    for (const line of props.lines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
        throw new DeliveryNoteError(
          'DELIVERY_NOTE_QUANTITY_INVALID',
          `Line for ${line.productVariantId} carries a quantity that is not a positive number.`,
        );
      }
    }
    return new DeliveryNote({
      id: Identifier.generate(),
      companyId: props.companyId,
      branchId: props.branchId,
      warehouseId: props.warehouseId,
      customerId: props.customerId,
      noteNumber: props.noteNumber,
      lines: [...props.lines],
      status: 'draft',
      issuedAt: null,
      costPiasters: null,
      invoiceOrderId: null,
      cancelledAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  public static reconstitute(props: DeliveryNoteProps): DeliveryNote {
    return new DeliveryNote(props);
  }

  /** The goods leave. From here the note is a document the customer signed. */
  public issue(costPiasters: number, at: string = new Date().toISOString()): void {
    if (this._status === 'cancelled') {
      throw new DeliveryNoteError('DELIVERY_NOTE_CANCELLED', 'This delivery note was cancelled.');
    }
    if (this._status !== 'draft') {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_ALREADY_ISSUED',
        `This delivery note was already issued on ${this._issuedAt}.`,
      );
    }
    if (!Number.isFinite(costPiasters) || costPiasters <= 0) {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_COST_MISSING',
        'Goods cannot leave without their cost: the delivery posts that cost out of stock, and a note with no cost would move stock the ledger cannot follow.',
      );
    }
    this._status = 'issued';
    this._issuedAt = at;
    this._costPiasters = costPiasters;
  }

  /** The invoice catches up with the goods, and points at the sale that billed them. */
  public markInvoiced(orderId: string): void {
    if (this._status === 'cancelled') {
      throw new DeliveryNoteError('DELIVERY_NOTE_CANCELLED', 'This delivery note was cancelled.');
    }
    if (this._invoiceOrderId !== null) {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_ALREADY_INVOICED',
        `This delivery note was already invoiced by order ${this._invoiceOrderId}.`,
      );
    }
    if (this._status !== 'issued') {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_NOT_ISSUED',
        'The goods have not left yet, so there is nothing to invoice against this note.',
      );
    }
    this._status = 'invoiced';
    this._invoiceOrderId = orderId;
  }

  /** Only goods that never left can be cancelled. */
  public cancel(at: string = new Date().toISOString()): void {
    if (this._status === 'invoiced') {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_ALREADY_INVOICED',
        'This delivery note has been invoiced; reverse the sale rather than cancelling the note.',
      );
    }
    if (this._status === 'cancelled') return;
    this._status = 'cancelled';
    this._cancelledAt = at;
  }

  /** The value of the goods on this note, in piasters. */
  public get totalPiasters(): number {
    return this.lines.reduce((sum, line) => sum + Math.round(line.quantity * line.unitPricePiasters), 0);
  }
}
