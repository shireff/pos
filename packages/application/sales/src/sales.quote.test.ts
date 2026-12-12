import { describe, it, expect, vi } from 'vitest';
import { CreateQuoteCommand, ConvertQuoteCommand, type QuoteRepository, type QuoteNumberPort } from './use-cases';
import { Quote } from '@packages/domain-sales';

function repos() {
  const store = new Map<string, Quote>();
  const repo: QuoteRepository = {
    findById: vi.fn((id: string) => Promise.resolve(store.get(id) ?? null)),
    findByCompany: vi.fn().mockResolvedValue([]),
    save: vi.fn((q: Quote) => {
      store.set(q.id, q);
      return Promise.resolve();
    }),
  };
  return { repo, store };
}

function numbers(): QuoteNumberPort {
  let n = 0;
  return { next: vi.fn(() => Promise.resolve(`Q-20261212-${String(++n).padStart(4, '0')}`)) };
}

const validUntil = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

function input() {
  return {
    companyId: 'c1',
    branchId: 'b1',
    createdByUserId: 'k1',
    validUntil,
    lines: [
      {
        productVariantId: 'v1',
        productId: 'p1',
        description: 'Chair',
        quantity: 2,
        unitPricePiasters: 5000,
        discountAmountPiasters: 0,
      },
    ],
  };
}

describe('quotations — sales/quote.test.ts', () => {
  it('numbers a quote from the quote series and stores it as a draft', async () => {
    const { repo, store } = repos();
    const quote = await new CreateQuoteCommand(repo, numbers()).execute(input());
    expect(quote.quoteNumber).toBe('Q-20261212-0001');
    expect(quote.status).toBe('draft');
    expect(store.get(quote.id)).toBeDefined();
  });

  it('keeps a quote series of its own, incrementing per quote', async () => {
    const { repo } = repos();
    const cmd = new CreateQuoteCommand(repo, numbers());
    const a = await cmd.execute(input());
    const b = await cmd.execute(input());
    expect(a.quoteNumber).not.toBe(b.quoteNumber);
    expect(a.quoteNumber).toMatch(/^Q-/);
  });

  it('converts a quote into a sale and links the two', async () => {
    const { repo, store } = repos();
    const quote = await new CreateQuoteCommand(repo, numbers()).execute(input());
    const createSale = vi.fn().mockResolvedValue('order-1');
    const converted = await new ConvertQuoteCommand(repo).execute({
      companyId: 'c1',
      quoteId: quote.id,
      createSale,
    });
    expect(createSale).toHaveBeenCalledTimes(1);
    expect(createSale.mock.calls[0][0].quoteNumber).toBe(quote.quoteNumber);
    expect(converted.status).toBe('converted');
    expect(converted.convertedOrderId).toBe('order-1');
    expect(store.get(quote.id)?.convertedOrderId).toBe('order-1');
  });

  it('refuses to convert the same quote twice, so one quote cannot become two sales', async () => {
    const { repo } = repos();
    const quote = await new CreateQuoteCommand(repo, numbers()).execute(input());
    const cmd = new ConvertQuoteCommand(repo);
    await cmd.execute({ companyId: 'c1', quoteId: quote.id, createSale: () => Promise.resolve('order-1') });
    await expect(
      cmd.execute({ companyId: 'c1', quoteId: quote.id, createSale: () => Promise.resolve('order-2') }),
    ).rejects.toThrow(/already converted/);
  });

  it('does not create a sale from an expired quote', async () => {
    const { repo } = repos();
    const quote = await new CreateQuoteCommand(repo, numbers()).execute({
      ...input(),
      validUntil: new Date(Date.now() + 50).toISOString(),
    });
    const createSale = vi.fn().mockResolvedValue('order-1');
    const cmd = new ConvertQuoteCommand(repo);
    await new Promise((r) => setTimeout(r, 60));
    await expect(cmd.execute({ companyId: 'c1', quoteId: quote.id, createSale })).rejects.toThrow(
      /expired/,
    );
    // No sale is created for a quote that has expired: the check runs first, so
    // there is no orphan order left behind by a failed conversion.
    expect(createSale).not.toHaveBeenCalled();
  });

  it('refuses a quote that does not exist', async () => {
    const { repo } = repos();
    await expect(
      new ConvertQuoteCommand(repo).execute({
        companyId: 'c1',
        quoteId: 'missing',
        createSale: () => Promise.resolve('order-1'),
      }),
    ).rejects.toThrow(/not found/);
  });
});
