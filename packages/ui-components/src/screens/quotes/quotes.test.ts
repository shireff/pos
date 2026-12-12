import { describe, expect, it } from 'vitest';
import { draftTotalPiasters } from './QuotesScreen';
import salesReducer, {
  convertQuote,
  createQuote,
  fetchQuotes,
  quoteCanBeConverted,
  type Quote,
} from '../../store/salesSlice';

/**
 * Two money questions: what a quote is worth, and whether it may still become a
 * sale.
 *
 * A quote that converts twice takes payment twice, and a quote that converts
 * after it expired sells at a price the shop no longer offers. The server refuses
 * both; these are the rules the screen has to agree with so it never offers the
 * button.
 */
function makeQuote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: 'quote-1',
    companyId: 'company-1',
    branchId: 'branch-1',
    quoteNumber: 'Q-0001',
    customerId: null,
    customerName: 'عميل',
    createdByUserId: 'user-1',
    status: 'draft',
    validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    subtotalPiasters: 4500,
    discountTotalPiasters: 0,
    totalPiasters: 4500,
    convertedOrderId: null,
    notes: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    lines: [
      {
        id: 'line-1',
        productVariantId: 'variant-1',
        productId: 'product-1',
        description: 'شاي',
        quantity: 3,
        unitPricePiasters: 1500,
        discountAmountPiasters: 0,
      },
    ],
    ...overrides,
  };
}

const line = (quantity: number, unitPricePiasters: number) => ({
  key: `${quantity}-${unitPricePiasters}`,
  productVariantId: 'variant-1',
  productId: 'product-1',
  description: 'شاي',
  quantity,
  unitPricePiasters,
});

describe('what a draft quote is worth', () => {
  it('adds the lines, quantity times price', () => {
    expect(draftTotalPiasters([line(3, 1500), line(2, 250)])).toBe(5000);
  });

  it('is zero for an empty draft, so nothing is offered before there is anything to offer', () => {
    expect(draftTotalPiasters([])).toBe(0);
  });
});

describe('whether a quote may become a sale', () => {
  const now = new Date('2026-12-12T12:00:00.000Z');

  it('allows a draft that has not expired', () => {
    expect(quoteCanBeConverted(makeQuote({ validUntil: '2026-12-19T12:00:00.000Z' }), now)).toBe(true);
  });

  it('refuses one that was already converted, so payment cannot be taken twice', () => {
    expect(quoteCanBeConverted(makeQuote({ status: 'converted', convertedOrderId: 'order-1' }), now)).toBe(false);
  });

  it('refuses a cancelled quote', () => {
    expect(quoteCanBeConverted(makeQuote({ status: 'cancelled' }), now)).toBe(false);
  });

  it('refuses one whose price stopped being offered', () => {
    expect(quoteCanBeConverted(makeQuote({ validUntil: '2026-12-01T12:00:00.000Z' }), now)).toBe(false);
  });

  it('refuses one that expires exactly now, which is what the domain does', () => {
    expect(quoteCanBeConverted(makeQuote({ validUntil: now.toISOString() }), now)).toBe(false);
  });
});

describe('the quotes list', () => {
  const initial = salesReducer(undefined, { type: '@@INIT' });

  it('loads what the server has', () => {
    const state = salesReducer(initial, fetchQuotes.fulfilled([makeQuote()], 'req-1', undefined));
    expect(state.quotes.map((q) => q.id)).toEqual(['quote-1']);
    expect(state.quotesStatus).toBe('succeeded');
  });

  it('puts a new quote at the top of the list', () => {
    const state = salesReducer(initial, createQuote.fulfilled(makeQuote(), 'req-2', {
      branchId: 'branch-1',
      validUntil: '2026-12-19T12:00:00.000Z',
      lines: [
        {
          productVariantId: 'variant-1',
          productId: 'product-1',
          description: 'شاي',
          quantity: 3,
          unitPricePiasters: 1500,
        },
      ],
    }));
    expect(state.quotes[0]?.quoteNumber).toBe('Q-0001');
  });

  it('replaces the quote with the converted one, keeping its identity', () => {
    const loaded = salesReducer(initial, fetchQuotes.fulfilled([makeQuote()], 'req-1', undefined));
    const converted = salesReducer(
      loaded,
      convertQuote.fulfilled(
        makeQuote({ status: 'converted', convertedOrderId: 'order-9' }),
        'req-3',
        { quoteId: 'quote-1', payments: [{ tenderType: 'cash', amountPiasters: 4500 }] },
      ),
    );

    expect(converted.quotes).toHaveLength(1);
    expect(converted.quotes[0].status).toBe('converted');
    expect(converted.quotes[0].convertedOrderId).toBe('order-9');
  });

  it('keeps the refusal, so the screen can say why the conversion did not happen', () => {
    const state = salesReducer(
      initial,
      convertQuote.rejected(null, 'req-4', { quoteId: 'quote-1', payments: [] }, 'Quote Q-0001 expired'),
    );

    expect(state.quotesStatus).toBe('failed');
    expect(state.quotesError).toBe('Quote Q-0001 expired');
  });
});
