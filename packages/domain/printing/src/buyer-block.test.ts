/**
 * The buyer block on a standard tax invoice (docs/Buyer_Identity.md).
 *
 * A standard (B2B) tax invoice is a document about a named buyer, so the buyer's
 * registered identity prints in the document's own details: name, tax number,
 * commercial register, national ID and address, each only when the sale recorded
 * it. A simplified invoice is a B2C document and prints no buyer block at all,
 * even when the shop recorded a customer for its own reasons.
 *
 * Nothing here is filled in: a missing field is a row that does not exist. A
 * dash or a blank on a fiscal document reads as a number the shop forgot, and
 * the buyer cannot deduct tax against it.
 */
import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument } from './builders';
import type { DocumentContext, ReceiptSource } from './builders';
import type { BuyerIdentity } from '@packages/domain-tax';

const buyer: BuyerIdentity = {
  name: 'شركة النيل للتجارة',
  type: 'business',
  taxRegistrationNumber: '102010201',
  commercialRegisterNumber: '12345',
  address: {
    countryCode: 'EG',
    governorate: 'الجيزة',
    city: 'الدقي',
    street: 'شارع نبيل الوقاد',
    buildingNumber: '17',
  },
};

const source = (overrides: Partial<ReceiptSource> = {}): ReceiptSource => ({
  orderId: 'INV-000006',
  lines: [{ name: 'حليب', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 }],
  subtotalPiasters: 3000,
  taxPiasters: 420,
  grandTotalPiasters: 3420,
  customerName: 'شركة النيل للتجارة',
  createdAt: '2026-12-12T10:30:00+02:00',
  ...overrides,
});

const context = (locale: 'ar' | 'en' = 'ar'): DocumentContext => ({
  company: { companyName: 'Al Sharq', branchName: 'Maadi', taxRegistrationNumber: '310123456700003' },
  locale,
  numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
  vatRatePercent: 14,
  eInvoicingEnabled: true,
});

/** The buyer rows, keyed by the field they print. */
function buyerRows(document: ReturnType<typeof buildInvoiceDocument>): Record<string, string> {
  return Object.fromEntries(
    document.meta
      .filter((field) => field.key?.startsWith('buyer-'))
      .map((field) => [field.key as string, `${field.label}=${field.value}`]),
  );
}

describe('the buyer block on a standard tax invoice', () => {
  it('prints the registered identity the sale recorded', () => {
    const invoice = buildInvoiceDocument(source({ invoiceKind: 'standard', buyer }), context(), 'A4');
    const rows = buyerRows(invoice);
    expect(rows['buyer-name']).toBe('اسم المشتري=شركة النيل للتجارة');
    expect(rows['buyer-tax-number']).toBe('الرقم الضريبي للمشتري=102010201');
    expect(rows['buyer-register']).toBe('السجل التجاري=12345');
    expect(rows['buyer-address']).toBe(
      'عنوان المشتري=17، شارع نبيل الوقاد، الجيزة، الدقي، EG',
    );
    // The buyer block replaces the plain customer pair: the name is the same
    // person, and printing it twice under two labels reads as two parties.
    expect(invoice.meta.some((field) => field.key === 'customer')).toBe(false);
  });

  it('prints in the document’s language', () => {
    const invoice = buildInvoiceDocument(source({ invoiceKind: 'standard', buyer }), context('en'), 'A4');
    const rows = buyerRows(invoice);
    expect(rows['buyer-name']).toBe('Buyer name=شركة النيل للتجارة');
    expect(rows['buyer-tax-number']).toBe('Buyer tax no.=102010201');
    expect(rows['buyer-address']).toBe(
      'Buyer address=17, شارع نبيل الوقاد, الجيزة, الدقي, EG',
    );
  });

  it('prints a row only for what was recorded: no placeholder for a missing tax number', () => {
    const invoice = buildInvoiceDocument(
      source({
        invoiceKind: 'standard',
        buyer: { ...buyer, taxRegistrationNumber: null, commercialRegisterNumber: null },
      }),
      context(),
      'A4',
    );
    const rows = buyerRows(invoice);
    expect(rows['buyer-name']).toBeDefined();
    expect(rows['buyer-tax-number']).toBeUndefined();
    expect(rows['buyer-register']).toBeUndefined();
  });

  it('prints the national ID of an individual buyer instead of a tax number', () => {
    const invoice = buildInvoiceDocument(
      source({
        invoiceKind: 'standard',
        buyer: { name: 'أحمد محمود', type: 'individual', nationalId: '29001011234567', address: buyer.address },
      }),
      context(),
      'A4',
    );
    expect(buyerRows(invoice)['buyer-national-id']).toBe('الرقم القومي للمشتري=29001011234567');
  });

  it('stays off a simplified invoice, even when the shop recorded a customer', () => {
    const invoice = buildInvoiceDocument(source({ invoiceKind: 'simplified', buyer }), context(), 'A4');
    expect(buyerRows(invoice)).toEqual({});
    // The customer's name is still the sale's customer, as the approved sheet shows.
    expect(invoice.meta.some((field) => field.key === 'customer')).toBe(true);
  });

  it('stays off a sale that recorded no kind at all, which is every sale before this field', () => {
    const invoice = buildInvoiceDocument(source({ buyer }), context(), 'A4');
    expect(buyerRows(invoice)).toEqual({});
  });

  it('never prints a buyer block on a thermal receipt', () => {
    const receipt = buildReceiptDocument(source({ invoiceKind: 'standard', buyer }), context());
    expect(receipt.meta.some((field) => field.key?.startsWith('buyer-'))).toBe(false);
  });
});
