import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument } from '@packages/domain-printing';
import { buildFlow } from './flow';

const context = {
  company: { companyName: 'متجر', branchName: 'فرع' },
  locale: 'ar' as const,
  numerals: 'latin' as const,
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
};

const source = {
  orderId: 'o-1',
  createdAt: '2026-12-12T09:30:00.000Z',
  subtotalPiasters: 10000,
  taxPiasters: 0,
  grandTotalPiasters: 10000,
  lines: [
    {
      name: 'بوتاجاز',
      qty: 1,
      unitPricePiasters: 10000,
      lineTotalPiasters: 10000,
      taxExemption: {
        treatment: 'exempt' as const,
        provision: 'البند 19 من قائمة السلع والخدمات المعفاة',
      },
    },
  ],
};

const options = { showSku: false, showTaxRegistration: true, footerLines: [] };

describe('the flow every renderer walks', () => {
  it('puts the statement under the item on 80mm paper', () => {
    const blocks = buildFlow(buildReceiptDocument(source, context), options);
    const texts = blocks.filter((b) => b.kind === 'text').map((b) => (b as { text: string }).text);

    expect(texts.some((t) => t.includes('معفى من الضريبة'))).toBe(true);
    // Directly under the item, before its quantity/price row.
    const itemIndex = texts.indexOf('بوتاجاز');
    expect(texts[itemIndex + 1]).toContain('معفى من الضريبة');
  });

  it('puts the statement under the table on A4, prefixed with the item', () => {
    const blocks = buildFlow(buildInvoiceDocument(source, context), options);
    const texts = blocks.filter((b) => b.kind === 'text').map((b) => (b as { text: string }).text);

    expect(texts.some((t) => t.startsWith('بوتاجاز: ') && t.includes('معفى من الضريبة'))).toBe(true);
  });
});
