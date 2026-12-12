import { describe, expect, it } from 'vitest';
import type { DocumentContext } from './builders';
import { buildVoucherDocument, type VoucherSource } from './voucher';

const context: DocumentContext = {
  company: {
    companyName: 'متجر الشرق',
    branchName: 'فرع المعادي',
    branchAddress: '١٢ شارع ٩',
  },
  locale: 'ar',
  numerals: 'latin',
  currencyCode: 'EGP',
  timeZone: 'Africa/Cairo',
};

const payment: VoucherSource = {
  id: 'voucher-1',
  kind: 'payment',
  seriesNumber: 'PV-000002',
  occurredAt: '2026-12-12T12:00:00.000Z',
  partyName: 'مكتبة النور',
  amountPiasters: 6000,
  description: 'أكياس وورق',
  categoryName: 'مستلزمات',
  issuedByName: 'أحمد',
  approvedByName: 'المالك',
};

describe('the voucher on paper', () => {
  it('carries the series number, the amount in words, both names and a signature line', () => {
    const document = buildVoucherDocument(payment, context);
    const values = document.meta.map((field) => `${field.label}: ${field.value}`);
    expect(document.title).toBe('سند صرف');
    expect(document.kind).toBe('invoice-a4');
    expect(values).toContain('رقم السند: PV-000002');
    // The shop's date, not an ISO string with an offset in it.
    expect(values).toContain('التاريخ: 12/12/2026 14:00');
    // The header chip names the paper that was signed, not the sheet it borrows.
    expect(document.kindLabel).toBe('سند صرف');
    expect(values).toContain('المبلغ: 60.00');
    expect(values).toContain('المبلغ بالحروف: فقط ستون جنيهًا و صفر قرش لا غير');
    expect(values).toContain('صادر من: أحمد');
    expect(values).toContain('اعتماد: المالك');
    expect(values).toContain('البند: مستلزمات');
    expect(document.footer.notes.join(' ')).toContain('التوقيع');
  });

  it('prints the same voucher on the thermal roll from one source', () => {
    const thermal = buildVoucherDocument({ ...payment, paper: '80mm' }, context);
    expect(thermal.paper).toBe('80mm');
    expect(thermal.kind).toBe('receipt-80mm');
    expect(thermal.meta.map((field) => field.value)).toContain('PV-000002');
    expect(thermal.body.type).toBe('text');
  });

  it('titles a receipt differently from a payment', () => {
    expect(buildVoucherDocument({ ...payment, kind: 'receipt' }, context).title).toBe('سند قبض');
  });
});
