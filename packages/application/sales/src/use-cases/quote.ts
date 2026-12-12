import { Quote, type QuoteLineProps } from '@packages/domain-sales';
import { Identifier } from '@packages/shared-kernel';

/** Where quotes are kept. */
export interface QuoteRepository {
  findById(id: string, companyId: string): Promise<Quote | null>;
  findByCompany(companyId: string, branchId?: string): Promise<Quote[]>;
  save(quote: Quote): Promise<void>;
}

/**
 * Allocates the next quote number from the quote's own series.
 *
 * Quotes never share the invoice series: a quote is not a fiscal document, and a
 * gap in the invoice series is a question from an inspector.
 */
export interface QuoteNumberPort {
  next(input: { companyId: string; branchId: string; at: Date }): Promise<string>;
}

export interface CreateQuoteInput {
  companyId: string;
  branchId: string;
  createdByUserId: string;
  customerId?: string | null;
  customerName?: string | null;
  validUntil: string;
  notes?: string | null;
  lines: Array<Omit<QuoteLineProps, 'id' | 'quoteId' | 'productId'> & { productId: string }>;
}

export class CreateQuoteCommand {
  public constructor(
    private readonly quotes: QuoteRepository,
    private readonly numbers: QuoteNumberPort,
  ) {}

  async execute(input: CreateQuoteInput): Promise<Quote> {
    const quoteNumber = await this.numbers.next({
      companyId: input.companyId,
      branchId: input.branchId,
      at: new Date(),
    });

    const quote = Quote.create({
      companyId: input.companyId,
      branchId: input.branchId,
      quoteNumber,
      createdByUserId: input.createdByUserId,
      customerId: input.customerId ?? null,
      customerName: input.customerName ?? null,
      validUntil: input.validUntil,
      notes: input.notes ?? null,
      lines: input.lines,
    });

    await this.quotes.save(quote);
    return quote;
  }
}

export interface ConvertQuoteInput {
  companyId: string;
  quoteId: string;
  /** Creates the sale from the quote and returns the order id. */
  createSale: (quote: Quote) => Promise<string>;
}

/**
 * Turns a quote into a sale.
 *
 * The sale is created first and the quote is marked converted with its order id,
 * so a failure at either step leaves one of them visibly undone rather than a
 * quote that claims a sale nobody can find.
 */
export class ConvertQuoteCommand {
  public constructor(private readonly quotes: QuoteRepository) {}

  async execute(input: ConvertQuoteInput): Promise<Quote> {
    const quote = await this.quotes.findById(input.quoteId, input.companyId);
    if (!quote) throw new Error(`Quote ${input.quoteId} not found`);
    if (quote.status === 'converted') {
      throw new Error(`Quote ${quote.quoteNumber} was already converted to order ${quote.convertedOrderId}`);
    }
    if (quote.isExpired()) {
      // Checked before the sale is created: an expired quote must not leave an
      // orphan order behind while the conversion fails.
      quote.expire();
      await this.quotes.save(quote);
      throw new Error(`Quote ${quote.quoteNumber} expired on ${quote.validUntil}; issue a new quote`);
    }

    const orderId = await input.createSale(quote);
    quote.convertToSale(orderId);
    await this.quotes.save(quote);
    return quote;
  }
}

export class GetQuoteQuery {
  public constructor(private readonly quotes: QuoteRepository) {}

  async execute(input: { companyId: string; quoteId: string }): Promise<Quote | null> {
    return this.quotes.findById(input.quoteId, input.companyId);
  }
}

export class ListQuotesQuery {
  public constructor(private readonly quotes: QuoteRepository) {}

  async execute(input: { companyId: string; branchId?: string }): Promise<Quote[]> {
    return this.quotes.findByCompany(input.companyId, input.branchId);
  }
}

export { Identifier };
