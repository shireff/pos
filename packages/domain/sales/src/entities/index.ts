import { Identifier, isPositiveQuantity, piastersForQuantity } from '@packages/shared-kernel';
import { TenderType, ReturnStatus, RefundMethod } from '../value-objects';

// ─── OrderLine ───────────────────────────────────────────────────────────────

export interface OrderLineProps {
  id: string;
  orderId: string;
  productVariantId: string;
  batchId: string | null;
  /**
   * How much was sold, as a decimal measured to a thousandth.
   *
   * Not an integer: a butcher sells 1.25 kg, a fuel station 12.480 litres. The
   * line total is `quantity × unit price` under one rounding rule
   * (BR-XCT-009), so this figure and the money it produces cannot drift apart.
   */
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters: number;
  taxAmountPiasters: number;
  costSnapshotPiasters: number;
  /**
   * The item's name as it was at the moment of sale.
   *
   * Snapshotted, not looked up later: an invoice records what was sold when it was
   * sold, and a product renamed or deleted tomorrow must not rewrite yesterday's
   * document. Optional in the props so a line written before this field existed
   * still reconstitutes; it falls back to the variant id, which is all those old
   * rows can honestly show.
   */
  productName?: string;
  /** The variant's SKU at sale time, when it had one. */
  sku?: string | null;
  /**
   * The tax treatment this line was sold under, recorded at the time of sale.
   *
   * Stored, not re-derived: a product's exemption can change after the sale and
   * an issued invoice must keep saying what it said. Orders written before
   * exemptions existed read back as `standard`.
   */
  taxTreatment?: 'standard' | 'exempt' | 'zero_rated';
  /** The schedule entry the line was exempted under, when it was. */
  taxExemptionCode?: string | null;
}

export class OrderLine {
  public readonly id: string;
  public readonly orderId: string;
  public readonly productVariantId: string;
  public readonly batchId: string | null;
  public readonly quantity: number;
  public readonly unitPricePiasters: number;
  public readonly discountAmountPiasters: number;
  public readonly taxAmountPiasters: number;
  public readonly costSnapshotPiasters: number;
  public readonly productName: string;
  public readonly sku: string | null;
  public readonly taxTreatment: 'standard' | 'exempt' | 'zero_rated';
  public readonly taxExemptionCode: string | null;

  private constructor(props: OrderLineProps) {
    if (!isPositiveQuantity(props.quantity))
      throw new Error(
        'OrderLine quantity must be more than zero, measured to at most three decimal places',
      );
    this.id = props.id;
    this.orderId = props.orderId;
    this.productVariantId = props.productVariantId;
    this.batchId = props.batchId;
    this.quantity = props.quantity;
    this.unitPricePiasters = props.unitPricePiasters;
    this.discountAmountPiasters = props.discountAmountPiasters;
    this.taxAmountPiasters = props.taxAmountPiasters;
    this.costSnapshotPiasters = props.costSnapshotPiasters;
    const name = (props.productName ?? '').trim();
    this.productName = name === '' ? props.productVariantId : name;
    this.sku = props.sku ?? null;
    this.taxTreatment = props.taxTreatment ?? 'standard';
    this.taxExemptionCode = props.taxExemptionCode ?? null;
    if (this.taxTreatment !== 'standard' && this.taxAmountPiasters !== 0)
      throw new Error('An exempt or zero-rated line cannot carry tax');
    if (this.taxTreatment === 'standard' && this.taxExemptionCode)
      throw new Error('A standard-rated line cannot name an exemption');
  }

  public static create(props: Omit<OrderLineProps, 'id'>): OrderLine {
    if (props.discountAmountPiasters > piastersForQuantity(props.quantity, props.unitPricePiasters))
      throw new Error('Discount cannot exceed line subtotal');
    return new OrderLine({ id: Identifier.generate(), ...props });
  }

  public static reconstitute(props: OrderLineProps): OrderLine {
    return new OrderLine(props);
  }

  /**
   * The line's money, from its decimal quantity, under the one rounding rule:
   * quantity × unit price rounded half up to the piaster, then the line's own
   * discount and tax. The same call the till shows and the receipt prints.
   */
  public get lineTotalPiasters(): number {
    return (
      piastersForQuantity(this.quantity, this.unitPricePiasters) -
      this.discountAmountPiasters +
      this.taxAmountPiasters
    );
  }
}

// ─── Payment ─────────────────────────────────────────────────────────────────

export interface PaymentProps {
  id: string;
  orderId: string;
  tenderType: TenderType;
  amountPiasters: number;
  providerReference: string | null;
}

export class Payment {
  public readonly id: string;
  public readonly orderId: string;
  public readonly tenderType: TenderType;
  public readonly amountPiasters: number;
  public readonly providerReference: string | null;

  private constructor(props: PaymentProps) {
    if (props.amountPiasters <= 0) throw new Error('Payment amount must be positive');
    this.id = props.id;
    this.orderId = props.orderId;
    this.tenderType = props.tenderType;
    this.amountPiasters = props.amountPiasters;
    this.providerReference = props.providerReference;
  }

  public static create(props: Omit<PaymentProps, 'id'>): Payment {
    return new Payment({ id: Identifier.generate(), ...props });
  }

  public static reconstitute(props: PaymentProps): Payment {
    return new Payment(props);
  }
}

// ─── ReturnLine ──────────────────────────────────────────────────────────────

export interface ReturnLineProps {
  id: string;
  returnId: string;
  originalOrderLineId: string;
  productVariantId: string;
  batchId: string | null;
  /** How much came back, a decimal to the same thousandth a sale is measured to. */
  quantity: number;
  refundAmountPiasters: number;
  /** The item's name, copied from the order line this return is against. */
  productName?: string;
  sku?: string | null;
}

export class ReturnLine {
  public readonly id: string;
  public readonly returnId: string;
  public readonly originalOrderLineId: string;
  public readonly productVariantId: string;
  public readonly batchId: string | null;
  public readonly quantity: number;
  public readonly refundAmountPiasters: number;
  /** The item's name, carried over from the order line the return is against. */
  public readonly productName: string;
  public readonly sku: string | null;

  private constructor(props: ReturnLineProps) {
    if (!isPositiveQuantity(props.quantity))
      throw new Error(
        'ReturnLine quantity must be more than zero, measured to at most three decimal places',
      );
    this.id = props.id;
    this.returnId = props.returnId;
    this.originalOrderLineId = props.originalOrderLineId;
    this.productVariantId = props.productVariantId;
    this.batchId = props.batchId;
    this.quantity = props.quantity;
    this.refundAmountPiasters = props.refundAmountPiasters;
    const name = (props.productName ?? '').trim();
    this.productName = name === '' ? props.productVariantId : name;
    this.sku = props.sku ?? null;
  }

  public static create(props: Omit<ReturnLineProps, 'id'>): ReturnLine {
    return new ReturnLine({ id: Identifier.generate(), ...props });
  }

  public static reconstitute(props: ReturnLineProps): ReturnLine {
    return new ReturnLine(props);
  }
}

// ─── Return ──────────────────────────────────────────────────────────────────

export interface ReturnProps {
  id: string;
  /**
   * The tenant the return belongs to.
   *
   * A return without one was written with company_id null: the validator refused
   * it, so no return could be recorded at all, and the query that lists returns
   * pending approval would have matched every tenant's rows at once.
   */
  companyId: string;
  originalOrderId: string;
  returnedByUserId: string;
  approvedByUserId: string | null;
  reason: string;
  refundMethod: RefundMethod;
  status: ReturnStatus;
  refundAmountPiasters: number;
  createdAt: string;
  updatedAt: string;
  lines: ReturnLineProps[];
  voidedOrderId?: string | null;
}

export class Return {
  public readonly id: string;
  public readonly companyId: string;
  public readonly originalOrderId: string;
  public readonly returnedByUserId: string;
  public approvedByUserId: string | null;
  public readonly reason: string;
  public readonly refundMethod: RefundMethod;
  private _status: ReturnStatus;
  public readonly refundAmountPiasters: number;
  public readonly createdAt: string;
  private _updatedAt: string;
  private _lines: ReturnLine[] = [];
  public readonly voidedOrderId: string | null;

  private constructor(props: ReturnProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.originalOrderId = props.originalOrderId;
    this.returnedByUserId = props.returnedByUserId;
    this.approvedByUserId = props.approvedByUserId ?? null;
    this.reason = props.reason;
    this.refundMethod = props.refundMethod;
    this._status = props.status;
    this.refundAmountPiasters = props.refundAmountPiasters;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
    this.voidedOrderId = props.voidedOrderId ?? null;
    this._lines = props.lines.map((l) => ReturnLine.reconstitute(l));
  }

  public static create(
    props: Omit<ReturnProps, 'id' | 'createdAt' | 'updatedAt' | 'approvedByUserId' | 'lines'> & {
      lines?: ReturnLineProps[];
      approvedByUserId?: string | null;
    },
  ): Return {
    const now = new Date().toISOString();
    return new Return({
      ...props,
      lines: props.lines ?? [],
      approvedByUserId: props.approvedByUserId ?? null,
      id: Identifier.generate(),
      createdAt: now,
      updatedAt: now,
    });
  }

  public static reconstitute(props: ReturnProps): Return {
    return new Return(props);
  }

  public get status(): ReturnStatus {
    return this._status;
  }
  public get updatedAt(): string {
    return this._updatedAt;
  }
  public get lines(): readonly ReturnLine[] {
    return this._lines;
  }

  public addLine(line: ReturnLine): void {
    this._lines.push(line);
    this._updatedAt = new Date().toISOString();
  }

  public approve(approvedByUserId: string): void {
    if (this._status !== 'pending_approval') throw new Error('Return is not pending approval');
    this._status = 'approved';
    this.approvedByUserId = approvedByUserId;
    this._updatedAt = new Date().toISOString();
  }

  public reject(): void {
    if (this._status !== 'pending_approval') throw new Error('Return is not pending approval');
    this._status = 'rejected';
    this._updatedAt = new Date().toISOString();
  }
}

export { PaymentMethod, type PaymentMethodProps } from './payment-method.entity';
export { PaymentTransaction, type PaymentTransactionProps } from './payment-transaction.entity';
