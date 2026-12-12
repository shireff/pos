import { describe, it, expect } from 'vitest';
import { Quote } from './aggregates/quote.aggregate';

const future = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
const past = new Date(Date.now() - 1000).toISOString();

function quote(overrides: Partial<Parameters<typeof Quote.create>[0]> = {}) {
  return Quote.create({
    companyId: 'c1',
    branchId: 'b1',
    quoteNumber: 'Q-20261212-0001',
    createdByUserId: 'k1',
    validUntil: future,
    lines: [
      { productVariantId: 'v1', productId: 'p1', description: 'Chair', quantity: 2, unitPricePiasters: 5000, discountAmountPiasters: 1000 },
    ],
    ...overrides,
  });
}

describe('Quote', () => {
  it('totals its lines and holds no tax document identity', () => {
    const q = quote();
    expect(q.subtotalPiasters).toBe(10000);
    expect(q.discountTotalPiasters).toBe(1000);
    expect(q.totalPiasters).toBe(9000);
    expect(q.status).toBe('draft');
    // A quote is not a fiscal document: there is nothing to submit and no invoice number.
    expect(Object.keys(q)).not.toContain('invoiceNumber');
    expect(q.quoteNumber).toMatch(/^Q-/);
  });

  it('refuses a validity date in the past', () => {
    expect(() => quote({ validUntil: past })).toThrow(/valid for some time/);
  });

  it('refuses an empty quote', () => {
    expect(() => quote({ lines: [] })).toThrow(/at least one line/);
  });

  it('expires once the validity date passes', () => {
    const q = quote({ validUntil: new Date(Date.now() + 1000).toISOString() });
    expect(q.isExpired(new Date(Date.now() + 5000))).toBe(true);
    q.expire(new Date(Date.now() + 5000));
    expect(q.status).toBe('expired');
  });

  it('refuses to become a sale after it has expired', () => {
    const q = quote({ validUntil: new Date(Date.now() + 1000).toISOString() });
    expect(() => q.convertToSale('o1', new Date(Date.now() + 5000))).toThrow(/expired/);
    expect(q.status).toBe('expired');
  });

  it('keeps the link to the sale it became', () => {
    const q = quote();
    q.send();
    q.convertToSale('order-9');
    expect(q.status).toBe('converted');
    expect(q.convertedOrderId).toBe('order-9');
    expect(q.quoteNumber).toBe('Q-20261212-0001');
  });

  it('cannot be converted twice', () => {
    const q = quote();
    q.convertToSale('order-9');
    expect(() => q.convertToSale('order-10')).toThrow(/already converted/);
  });

  it('cannot be cancelled once converted, and cannot be sent once converted', () => {
    const q = quote();
    q.convertToSale('order-9');
    expect(() => q.cancel('changed mind')).toThrow(/cannot be cancelled/);
    expect(() => q.send()).toThrow(/cannot be sent/);
  });
});
