import { Identifier } from '@packages/shared-kernel';
import type { BuyerIdentity, InvoiceKind } from '@packages/domain-tax';
import { OrderStatus, TenderType, ShiftStatus, SplitTender } from '../value-objects';
import { OrderLine, OrderLineProps, Payment, PaymentProps, Return, ReturnProps } from '../entities';

export interface OrderProps {
  id: string;
  companyId: string;
  branchId: string;
  cashierId: string;
  /**
   * The cashier's name as the sale recorded it.
   *
   * An invoice prints a person, not an account id: the customer reads "أحمد",
   * not a ULID. Snapshotted for the same reason as the buyer — a reprint after
   * the user is renamed still has to show who rang the sale up.
   */
  cashierName?: string | null;
  customerId: string | null;
  /**
   * The customer's name as the sale recorded it.
   *
   * Carried on the sale rather than looked up at print time: a simplified
   * invoice prints the customer's name, and a reprint next month has to print
   * the name the customer gave, not whatever the record says after a rename.
   */
  customerName?: string | null;
  clientTxnId: string; // client-generated, used for idempotency
  shiftSessionId: string | null;
  status: OrderStatus;
  subtotalPiasters: number;
  discountTotalPiasters: number;
  taxTotalPiasters: number;
  grandTotalPiasters: number;
  /** Everything the customer handed over, change included. */
  tenderedPiasters?: number;
  /** What the cashier handed back. Zero for an exact tender. */
  changePiasters?: number;
  createdAt: string;
  updatedAt: string;
  /**
   * The number the customer reads, from the shop's own series.
   *
   * A fiscal document needs a number from a series, sequential and without gaps;
   * the order id is an internal identity and is not that number. Null on orders
   * written before the series existed.
   */
  invoiceNumber?: string | null;
  /**
   * How this sale was issued to the tax authority.
   *
   * A standard invoice names the buyer and is the document a business needs to
   * deduct the tax; a simplified one is the B2C receipt. Orders written before
   * the field existed were simplified, which is what a POS sells all day.
   */
  invoiceKind?: InvoiceKind;
  /**
   * The buyer's registered identity, copied from the customer when the sale
   * completed. A copy rather than a reference: the invoice has to keep naming
   * the buyer as they were when it was issued.
   */
  buyer?: BuyerIdentity | null;
  /**
   * The table this sale was rung at, on a shop that sells at tables.
   *
   * Copied from the ticket at the close, name included, for the same reason the
   * customer's name is copied: the receipt has to say the table the guests sat
   * at, and a table renamed or removed next month must not rewrite a document
   * already issued. Absent on a counter sale.
   */
  tableId?: string | null;
  tableName?: string | null;
}

export class Order {
  public readonly id: string;
  public readonly companyId: string;
  public readonly branchId: string;
  public readonly cashierId: string;
  public readonly cashierName: string | null;
  public readonly customerId: string | null;
  public readonly customerName: string | null;
  public readonly clientTxnId: string;
  public readonly shiftSessionId: string | null;
  private _status: OrderStatus;
  public readonly subtotalPiasters: number;
  public readonly discountTotalPiasters: number;
  public readonly taxTotalPiasters: number;
  public readonly grandTotalPiasters: number;
  public readonly tenderedPiasters: number;
  public readonly changePiasters: number;
  public readonly createdAt: string;
  private _updatedAt: string;
  private _invoiceNumber: string | null;
  private readonly _invoiceKind: InvoiceKind;
  private readonly _buyer: BuyerIdentity | null;
  private readonly _tableId: string | null;
  private readonly _tableName: string | null;

  private _lines: OrderLine[] = [];
  private _payments: Payment[] = [];
  private _returns: Return[] = [];

  private constructor(props: OrderProps) {
    if (props.grandTotalPiasters < 0) throw new Error('Order grandTotal cannot be negative');
    this.id = props.id;
    this.companyId = props.companyId;
    this.branchId = props.branchId;
    this.cashierId = props.cashierId;
    this.cashierName = props.cashierName ?? null;
    this.customerId = props.customerId;
    this.customerName = props.customerName ?? null;
    this.clientTxnId = props.clientTxnId;
    this.shiftSessionId = props.shiftSessionId;
    this._status = props.status;
    this.subtotalPiasters = props.subtotalPiasters;
    this.discountTotalPiasters = props.discountTotalPiasters;
    this.taxTotalPiasters = props.taxTotalPiasters;
    this.grandTotalPiasters = props.grandTotalPiasters;
    // Older orders predate change tracking: what they tendered was exactly the
    // total and nothing was handed back.
    this.tenderedPiasters = props.tenderedPiasters ?? props.grandTotalPiasters;
    this.changePiasters = props.changePiasters ?? 0;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
    this._invoiceNumber = props.invoiceNumber ?? null;
    this._invoiceKind = props.invoiceKind ?? 'simplified';
    this._buyer = props.buyer ?? null;
    this._tableId = props.tableId ?? null;
    this._tableName = props.tableName ?? null;
  }

  public get invoiceNumber(): string | null {
    return this._invoiceNumber;
  }

  /** How this sale was issued: a standard tax invoice, or a simplified one. */
  public get invoiceKind(): InvoiceKind {
    return this._invoiceKind;
  }

  /** The buyer as recorded when the sale completed, or null on an anonymous sale. */
  public get buyer(): BuyerIdentity | null {
    return this._buyer;
  }

  /** The table the guests sat at, when the shop sells at tables. */
  public get tableId(): string | null {
    return this._tableId;
  }

  /** The table's name as it was when the sale closed, for the printed document. */
  public get tableName(): string | null {
    return this._tableName;
  }

  /** Stamps the number from the shop's series, once. */
  public assignInvoiceNumber(invoiceNumber: string): void {
    if (this._invoiceNumber && this._invoiceNumber !== invoiceNumber) {
      throw new Error('This order already carries an invoice number');
    }
    this._invoiceNumber = invoiceNumber;
    this._updatedAt = new Date().toISOString();
  }

  public static complete(
    props: Omit<OrderProps, 'id' | 'status' | 'createdAt' | 'updatedAt'> & {
      lines: Omit<OrderLineProps, 'id' | 'orderId'>[];
      payments: Omit<PaymentProps, 'id' | 'orderId'>[];
    },
  ): Order {
    const now = new Date().toISOString();
    const orderId = Identifier.generate();

    // The customer must cover the total, and only cash may be over-tendered;
    // the excess is change the cashier hands back (BR-SAL-003, integer piasters).
    // SplitTender owns the rule, so the register, the API and this aggregate
    // cannot disagree about what a valid tender set is.
    // A giveaway has nothing to tender: no payment rows, no change, a real sale.
    const split =
      props.payments.length === 0 && props.grandTotalPiasters === 0
        ? null
        : SplitTender.create({
            tenders: props.payments.map((p) => ({
              tenderType: p.tenderType as TenderType,
              amountPiasters: p.amountPiasters,
            })),
            totalAmountPiasters: props.grandTotalPiasters,
          });

    const order = new Order({
      id: orderId,
      status: 'completed',
      createdAt: now,
      updatedAt: now,
      companyId: props.companyId,
      branchId: props.branchId,
      cashierId: props.cashierId,
      cashierName: props.cashierName ?? null,
      customerId: props.customerId ?? null,
      customerName: props.customerName ?? null,
      clientTxnId: props.clientTxnId,
      shiftSessionId: props.shiftSessionId ?? null,
      subtotalPiasters: props.subtotalPiasters,
      discountTotalPiasters: props.discountTotalPiasters,
      taxTotalPiasters: props.taxTotalPiasters,
      grandTotalPiasters: props.grandTotalPiasters,
      tenderedPiasters: split?.tenderedPiasters ?? 0,
      changePiasters: split?.changePiasters ?? 0,
      invoiceKind: props.invoiceKind ?? 'simplified',
      buyer: props.buyer ?? null,
      tableId: props.tableId ?? null,
      tableName: props.tableName ?? null,
    });

    order._lines = props.lines.map((l) => OrderLine.create({ ...l, orderId }));
    order._payments = props.payments.map((p) =>
      Payment.create({ ...p, orderId, tenderType: p.tenderType as TenderType }),
    );
    return order;
  }

  public static reconstitute(
    props: OrderProps,
    lines: OrderLineProps[],
    payments: PaymentProps[],
    returns: ReturnProps[],
  ): Order {
    const o = new Order(props);
    o._lines = lines.map((l) => OrderLine.reconstitute(l));
    o._payments = payments.map((p) => Payment.reconstitute(p));
    o._returns = returns.map((r) => Return.reconstitute(r));
    return o;
  }

  public get status(): OrderStatus {
    return this._status;
  }
  public get updatedAt(): string {
    return this._updatedAt;
  }
  public get lines(): readonly OrderLine[] {
    return this._lines;
  }
  public get payments(): readonly Payment[] {
    return this._payments;
  }
  public get returns(): readonly Return[] {
    return this._returns;
  }

  /**
   * Void the order. Permitted only while the order's shift session matches the
   * provided current session (BR-SAL-006). Returns the reason for audit.
   */
  public void(reason: string, currentShiftSessionId: string | null): void {
    if (this._status !== 'completed')
      throw new Error(`Cannot void an order in status "${this._status}"`);
    if (this.shiftSessionId !== currentShiftSessionId) {
      throw new Error(
        'Order can only be voided during the same shift session in which it was created (BR-SAL-006)',
      );
    }
    void reason; // reason logged upstream in command handler
    this._status = 'voided';
    this._updatedAt = new Date().toISOString();
  }

  public addReturn(returnEntity: Return): void {
    this._returns.push(returnEntity);
    const totalReturned = this._returns
      .filter((r) => r.status === 'approved')
      .reduce((s, r) => s + r.refundAmountPiasters, 0);
    this._status =
      totalReturned >= this.grandTotalPiasters ? 'fully_returned' : 'partially_returned';
    this._updatedAt = new Date().toISOString();
  }
}

// ─── ShiftSession ────────────────────────────────────────────────────────────

export interface ShiftSessionProps {
  id: string;
  companyId: string;
  branchId: string;
  cashierId: string;
  openedAt: string;
  closedAt: string | null;
  openingCashPiasters: number;
  closingCashPiasters: number | null;
  status: ShiftStatus;
}

export class ShiftSession {
  public readonly id: string;
  public readonly companyId: string;
  public readonly branchId: string;
  public readonly cashierId: string;
  public readonly openedAt: string;
  private _closedAt: string | null;
  public readonly openingCashPiasters: number;
  private _closingCashPiasters: number | null;
  private _status: ShiftStatus;

  private constructor(props: ShiftSessionProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.branchId = props.branchId;
    this.cashierId = props.cashierId;
    this.openedAt = props.openedAt;
    this._closedAt = props.closedAt;
    this.openingCashPiasters = props.openingCashPiasters;
    this._closingCashPiasters = props.closingCashPiasters;
    this._status = props.status;
  }

  public static open(props: {
    companyId: string;
    branchId: string;
    cashierId: string;
    openingCashPiasters: number;
  }): ShiftSession {
    return new ShiftSession({
      id: Identifier.generate(),
      companyId: props.companyId,
      branchId: props.branchId,
      cashierId: props.cashierId,
      openedAt: new Date().toISOString(),
      closedAt: null,
      openingCashPiasters: props.openingCashPiasters,
      closingCashPiasters: null,
      status: 'open',
    });
  }

  public static reconstitute(props: ShiftSessionProps): ShiftSession {
    return new ShiftSession(props);
  }

  public get status(): ShiftStatus {
    return this._status;
  }
  public get closedAt(): string | null {
    return this._closedAt;
  }
  public get closingCashPiasters(): number | null {
    return this._closingCashPiasters;
  }

  public close(closingCashPiasters: number): void {
    if (this._status !== 'open') throw new Error('Shift session is not open');
    this._closingCashPiasters = closingCashPiasters;
    this._closedAt = new Date().toISOString();
    this._status = 'closed';
  }
}
export { Quote, QuoteLine, type QuoteProps, type QuoteStatus, type QuoteLineProps } from './quote.aggregate';
export {
  addLine,
  addPayment,
  clearCustomer,
  createOpenInvoice,
  holdsWork,
  invoicesWithWork,
  liveLines,
  reconstituteOpenInvoice,
  removeLine,
  removePayment,
  setCustomer,
  setLineDiscount,
  setLineQuantity,
  setPaymentAmount,
  summarize,
  totalsOf,
  type AddLineInput,
  type NewOpenInvoiceInput,
  type OpenInvoice,
  type OpenInvoiceLine,
  type OpenInvoicePayment,
  type OpenInvoiceSummary,
  type OpenInvoiceTotals,
  type KitchenState,
} from './open-invoice';
export * from './delivery-note.aggregate';
