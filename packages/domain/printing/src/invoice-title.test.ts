/**
 * The document title follows the linkage (Printing.md §8.4).
 *
 * A shop that is not linked to a tax authority must not hand a customer a page
 * that says it issued a tax invoice: that is a claim about the shop, made to the
 * customer, and it has to be true. The rule is on the resolved linkage rather
 * than on the name of one authority, so the same condition holds when another
 * country's wiring lands.
 */
import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument } from './builders';
import type { DocumentContext, ReceiptSource } from './builders';
import { formatQuantity } from './document';
import { withFiscalQr } from './fiscal-qr';

const source: ReceiptSource = {
  orderId: 'ORD-1',
  lines: [{ name: 'حليب', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 }],
  subtotalPiasters: 3000,
  taxPiasters: 420,
  grandTotalPiasters: 3420,
  createdAt: '2026-12-12T10:30:00+02:00',
};

const context = (locale: 'ar' | 'en', linked: boolean): DocumentContext => ({
  company: { companyName: 'Al Sharq', branchName: 'Maadi', taxRegistrationNumber: '310123456700003' },
  locale,
  numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
  vatRatePercent: 14,
  eInvoicingEnabled: linked,
});

describe('invoice title', () => {
  it('claims a tax invoice only when the branch is linked', () => {
    expect(buildInvoiceDocument(source, context('ar', true), 'A4').title).toBe('فاتورة ضريبية');
    expect(buildInvoiceDocument(source, context('ar', false), 'A4').title).toBe('فاتورة');
  });

  it('follows the language as well as the linkage', () => {
    expect(buildInvoiceDocument(source, context('en', true), 'A4').title).toBe('Tax Invoice');
    expect(buildInvoiceDocument(source, context('en', false), 'A4').title).toBe('Invoice');
  });

  it('carries no fiscal code when the fiscal lane withholds the payload', () => {
    // Whether a tenant qualifies is decided where the payload is built; the printer
    // prints what it is handed, and nothing when it is handed nothing.
    const invoice = buildInvoiceDocument(source, context('ar', false), 'A4');
    expect(withFiscalQr(invoice).fiscalQr).toBeUndefined();
  });

  it('leaves the receipt title alone: a receipt is a receipt in both states', () => {
    expect(buildReceiptDocument(source, context('ar', true)).title).toBe('فاتورة');
    expect(buildReceiptDocument(source, context('ar', false)).title).toBe('فاتورة');
  });
});

describe('quantities are not money', () => {
  it('prints a whole count as a count', () => {
    // It used to go through the money formatter, which divided by a hundred and
    // printed two items as "0.02" on every invoice and receipt.
    expect(formatQuantity(2, 'arabic-indic')).toBe('٢');
    expect(formatQuantity(2, 'latin')).toBe('2');
    expect(formatQuantity(12, 'latin')).toBe('12');
  });

  it('keeps a weighed amount and trims its trailing zeros', () => {
    expect(formatQuantity(0.5, 'arabic-indic')).toBe('٠٫٥');
    expect(formatQuantity(1.25, 'latin')).toBe('1.25');
    expect(formatQuantity(0.125, 'latin')).toBe('0.125');
  });

  it('prints a zero quantity as zero rather than as an empty cell', () => {
    expect(formatQuantity(0, 'latin')).toBe('0');
  });
});
