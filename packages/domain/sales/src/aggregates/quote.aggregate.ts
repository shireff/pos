import { Identifier, isPositiveQuantity, piastersForQuantity } from '@packages/shared-kernel';

/**
 * A quotation: a price offered to a customer, not a sale and not a tax
 * document.
 *
 * It deliberately carries nothing a fiscal document needs — no invoice number,
 * no tax document identity, no submission state — so it cannot be mistaken for
 * one, and it holds no stock: a quote that reserved stock would take goods off
 * the shelf for every price a cashier ever wrote down.
 */
export type QuoteStatus = 'draft' | 'sent' | 'converted' | 'expired' | 'cancelled';

export interface QuoteLineProps {
  id: string;
  quoteId: string;
  productVariantId: string;
  /** The product behind the variant, so a quote can become a sale without guessing. */
  productId: string;
  description: string;
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters: number;
}

export interface QuoteProps {
  id: string;
  companyId: string;
  branchId: string;
  /** The quote's own series, never the invoice series. */
  quoteNumber: string;
  customerId: string | null;
  customerName: string | null;
  createdByUserId: string;
  status: QuoteStatus;
  validUntil: string;
  lines: QuoteLineProps[];
  subtotalPiasters: number;
  discountTotalPiasters: number;
  totalPiasters: number;
  /** Set when the quote became a sale, so the link points forward from here. */
  convertedOrderId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export class QuoteLine {
  public readonly id: string;
  public readonly quoteId: string;
  public readonly productVariantId: string;
  public readonly productId: string;
  public readonly description: string;
  public readonly quantity: number;
  public readonly unitPricePiasters: number;
  public readonly discountAmountPiasters: number;

  private constructor(props: QuoteLineProps) {
    if (!isPositiveQuantity(props.quantity))
      throw new Error(
        'Quote line quantity must be more than zero, measured to at most three decimal places',
      );
    this.id = props.id;
    this.quoteId = props.quoteId;
    this.productVariantId = props.productVariantId;
    this.productId = props.productId;
    this.description = props.description;
    this.quantity = props.quantity;
    this.unitPricePiasters = props.unitPricePiasters;
    this.discountAmountPiasters = props.discountAmountPiasters;
  }

  public static create(props: Omit<QuoteLineProps, 'id'>): QuoteLine {
    return new QuoteLine({ id: Identifier.generate(), ...props });
  }

  public get lineTotalPiasters(): number {
    return piastersForQuantity(this.quantity, this.unitPricePiasters) - this.discountAmountPiasters;
  }
}

export class Quote {
  private readonly props: QuoteProps;

  private constructor(props: QuoteProps) {
    this.props = { ...props, lines: [...props.lines] };
  }

  public static create(input: {
    companyId: string;
    branchId: string;
    quoteNumber: string;
    customerId?: string | null;
    customerName?: string | null;
    createdByUserId: string;
    validUntil: string;
    lines: Array<Omit<QuoteLineProps, 'id' | 'quoteId'>>;
    notes?: string | null;
    now?: string;
  }): Quote {
    if (input.lines.length === 0) throw new Error('A quote needs at least one line');
    const now = input.now ?? new Date().toISOString();
    if (new Date(input.validUntil).getTime() <= new Date(now).getTime()) {
      throw new Error('A quote must be valid for some time: validUntil is already in the past');
    }
    const id = Identifier.generate();
    const lines = input.lines.map((l) => QuoteLine.create({ ...l, quoteId: id }));
    const subtotal = lines.reduce((s, l) => s + piastersForQuantity(l.quantity, l.unitPricePiasters), 0);
    const discount = lines.reduce((s, l) => s + l.discountAmountPiasters, 0);
    if (discount > subtotal) throw new Error('Quote discount cannot exceed the subtotal');

    return new Quote({
      id,
      companyId: input.companyId,
      branchId: input.branchId,
      quoteNumber: input.quoteNumber,
      customerId: input.customerId ?? null,
      customerName: input.customerName ?? null,
      createdByUserId: input.createdByUserId,
      status: 'draft',
      validUntil: input.validUntil,
      lines: lines.map((l) => ({
        id: l.id,
        quoteId: l.quoteId,
        productVariantId: l.productVariantId,
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        discountAmountPiasters: l.discountAmountPiasters,
      })),
      subtotalPiasters: subtotal,
      discountTotalPiasters: discount,
      totalPiasters: subtotal - discount,
      convertedOrderId: null,
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  public static reconstitute(props: QuoteProps): Quote {
    return new Quote(props);
  }

  public get id(): string {
    return this.props.id;
  }
  public get companyId(): string {
    return this.props.companyId;
  }
  public get branchId(): string {
    return this.props.branchId;
  }
  public get quoteNumber(): string {
    return this.props.quoteNumber;
  }
  public get customerId(): string | null {
    return this.props.customerId;
  }
  public get customerName(): string | null {
    return this.props.customerName;
  }
  public get createdByUserId(): string {
    return this.props.createdByUserId;
  }
  public get status(): QuoteStatus {
    return this.props.status;
  }
  public get validUntil(): string {
    return this.props.validUntil;
  }
  public get lines(): readonly QuoteLineProps[] {
    return this.props.lines;
  }
  public get subtotalPiasters(): number {
    return this.props.subtotalPiasters;
  }
  public get discountTotalPiasters(): number {
    return this.props.discountTotalPiasters;
  }
  public get totalPiasters(): number {
    return this.props.totalPiasters;
  }
  public get convertedOrderId(): string | null {
    return this.props.convertedOrderId;
  }
  public get notes(): string | null {
    return this.props.notes;
  }
  public get createdAt(): string {
    return this.props.createdAt;
  }
  public get updatedAt(): string {
    return this.props.updatedAt;
  }

  public isExpired(now: Date = new Date()): boolean {
    if (this.props.status === 'converted' || this.props.status === 'cancelled') return false;
    return new Date(this.props.validUntil).getTime() <= now.getTime();
  }

  public send(): void {
    if (this.props.status !== 'draft') throw new Error(`A ${this.props.status} quote cannot be sent`);
    this.props.status = 'sent';
    this.props.updatedAt = new Date().toISOString();
  }

  public expire(now: Date = new Date()): void {
    if (this.props.status === 'converted' || this.props.status === 'cancelled') return;
    if (!this.isExpired(now)) return;
    this.props.status = 'expired';
    this.props.updatedAt = new Date().toISOString();
  }

  public cancel(reason: string): void {
    void reason;
    if (this.props.status === 'converted') throw new Error('A converted quote cannot be cancelled');
    this.props.status = 'cancelled';
    this.props.updatedAt = new Date().toISOString();
  }

  /**
   * Turns the quote into a sale. The quote keeps its identity and points at the
   * order; the order points back at the quote number, so neither is a copy of
   * the other and the trail survives.
   */
  public convertToSale(orderId: string, now: Date = new Date()): void {
    if (this.props.status === 'converted') {
      throw new Error(`Quote ${this.props.quoteNumber} was already converted to order ${this.props.convertedOrderId}`);
    }
    if (this.props.status === 'cancelled') throw new Error('A cancelled quote cannot become a sale');
    if (this.isExpired(now)) {
      this.props.status = 'expired';
      throw new Error(`Quote ${this.props.quoteNumber} expired on ${this.props.validUntil}; issue a new quote`);
    }
    this.props.status = 'converted';
    this.props.convertedOrderId = orderId;
    this.props.updatedAt = now.toISOString();
  }
}
