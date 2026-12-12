import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument, EN_PRINT_LABELS, AR_PRINT_LABELS } from './builders';
import type { CompanyIdentity, PrintDocument } from './document';

const company: CompanyIdentity = {
  companyName: 'بقالة النور',
  branchName: 'فرع إبشواي',
  taxRegistrationNumber: '123-456-789',
};

const context = {
  company,
  locale: 'ar' as const,
  numerals: 'latin' as const,
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
};

function source(overrides: Partial<Parameters<typeof buildReceiptDocument>[0]> = {}) {
  return {
    orderId: 'o-1',
    createdAt: '2026-12-12T09:30:00.000Z',
    subtotalPiasters: 20000,
    taxPiasters: 1400,
    grandTotalPiasters: 21400,
    lines: [
      {
        name: 'أسمنت',
        qty: 1,
        unitPricePiasters: 10000,
        lineTotalPiasters: 11400,
      },
      {
        name: 'بوتاجاز 12.5 كجم',
        qty: 1,
        unitPricePiasters: 10000,
        lineTotalPiasters: 10000,
        taxExemption: {
          treatment: 'exempt' as const,
          provision: 'البند 19 من قائمة السلع والخدمات المعفاة — قانون 67 لسنة 2016',
        },
      },
    ],
    ...overrides,
  };
}

describe('the printed statement of an exemption', () => {
  it('states the exemption and its provision on the invoice line', () => {
    const invoice = buildInvoiceDocument(source(), context);
    const exemptLine = invoice.body.type === 'items' ? invoice.body.items[1] : null;

    expect(exemptLine?.taxTreatment).toBe('exempt');
    expect(exemptLine?.taxStatement).toBe(
      `${AR_PRINT_LABELS.exemptStatement} — البند 19 من قائمة السلع والخدمات المعفاة — قانون 67 لسنة 2016`,
    );
  });

  it('says zero-rated, not exempt, when that is what the sale recorded', () => {
    const invoice = buildInvoiceDocument(
      source({
        lines: [
          {
            name: 'Paracetamol 500mg',
            qty: 2,
            unitPricePiasters: 1000,
            lineTotalPiasters: 2000,
            taxExemption: {
              treatment: 'zero_rated' as const,
              provision: 'Article 35 of the Implementing Regulations',
            },
          },
        ],
      }),
      { ...context, locale: 'en' as const },
    );
    const line = invoice.body.type === 'items' ? invoice.body.items[0] : null;

    expect(line?.taxTreatment).toBe('zero_rated');
    expect(line?.taxStatement).toBe(
      `${EN_PRINT_LABELS.zeroRatedStatement} — Article 35 of the Implementing Regulations`,
    );
  });

  it('leaves a standard-rated line with no statement at all', () => {
    const receipt = buildReceiptDocument(source(), context);
    const standard = receipt.body.type === 'items' ? receipt.body.items[0] : null;

    expect(standard?.taxStatement).toBeUndefined();
    expect(standard?.taxTreatment).toBeUndefined();
  });

  it('carries the same statement on the thermal receipt and the A4 invoice', () => {
    const docs: PrintDocument[] = [
      buildReceiptDocument(source(), context),
      buildInvoiceDocument(source(), context, 'A4'),
      buildInvoiceDocument(source(), context, 'A5'),
    ];
    for (const doc of docs) {
      const items = doc.body.type === 'items' ? doc.body.items : [];
      expect(items[1].taxStatement).toContain('البند 19');
    }
  });
});
