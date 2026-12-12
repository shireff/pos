/**
 * A restaurant's bill names the table it was for.
 *
 * The table is printed from the sale's own record, not looked up on the floor
 * plan at print time: a bill reprinted after the table was renamed or removed
 * still says where the guests sat. A counter sale has no table and its receipt
 * is what it was before tables existed.
 */
import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument } from './builders';
import type { DocumentContext, ReceiptSource } from './builders';

const source: ReceiptSource = {
  orderId: 'ORD-1',
  invoiceNumber: 'INV-2026-0001',
  lines: [
    { name: 'كفتة', qty: 1, unitPricePiasters: 12000, lineTotalPiasters: 12000 },
    { name: 'شاي', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
  ],
  subtotalPiasters: 15000,
  grandTotalPiasters: 15000,
  createdAt: '2026-12-12T19:30:00+02:00',
};

const context = (locale: 'ar' | 'en'): DocumentContext => ({
  company: { companyName: 'Al Sharq', branchName: 'Maadi', taxRegistrationNumber: '310123456700003' },
  locale,
  numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
});

describe('the table on a printed bill', () => {
  it('is printed on the thermal receipt, in the shop language', () => {
    const document = buildReceiptDocument({ ...source, tableName: '٧' }, context('ar'));
    const table = document.meta.find((field) => field.key === 'table');
    expect(table).toEqual({ key: 'table', label: 'الترابيزة', value: '٧' });
  });

  it('is printed on the sheet too', () => {
    const document = buildInvoiceDocument({ ...source, tableName: 'Terrace 2' }, context('en'), 'A4');
    const table = document.meta.find((field) => field.key === 'table');
    expect(table).toEqual({ key: 'table', label: 'Table', value: 'Terrace 2' });
  });

  it('is absent from a counter sale, which prints what it always printed', () => {
    const document = buildReceiptDocument(source, context('ar'));
    expect(document.meta.some((field) => field.key === 'table')).toBe(false);
  });
});
