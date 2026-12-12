/**
 * The fiscal code boundary (Printing.md §7).
 *
 * Printing is handed a payload and prints it. It never builds one, because the
 * tags a code carries are the fiscal lane's decision, and it never captions one
 * with a claim the fiscal lane did not write.
 */
import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument, labelsFor } from './builders';
import { withFiscalQr } from './fiscal-qr';

/** A payload as the fiscal lane produces it. Opaque to printing, which only prints it. */
const payload =
  'ASLYtNix2YPYqSDYp9mE2LTYsdmCINmE2YTYqtis2KfYsdipAg8zMTAxMjM0NTY3MDAwMDMDFDIwMjYtMTItMTJUMDg6MzA6MDBaBAYyNTEuOTQFBTMwLjk0';

const company = { companyName: 'متجر الشرق', branchName: 'فرع القاهرة', taxRegistrationNumber: '310123456700003' };
const source = {
  orderId: 'ORD-1',
  lines: [{ name: 'حليب طازج', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
  subtotalPiasters: 100,
  taxPiasters: 10,
  grandTotalPiasters: 110,
  createdAt: '2026-12-12T10:30:00+02:00',
};
const context = (locale: 'ar' | 'en') => ({
  company,
  locale,
  numerals: locale === 'ar' ? ('arabic-indic' as const) : ('latin' as const),
  currencyCode: locale === 'ar' ? 'ج.م' : 'EGP',
  timeZone: 'Africa/Cairo',
});

describe('withFiscalQr', () => {
  it('prints the payload it was given, character for character', () => {
    const document = withFiscalQr(buildInvoiceDocument(source, context('ar'), 'A4'), payload);
    // Printing neither re-encodes nor normalises it: what the fiscal lane signed
    // is what a scanner must read.
    expect(document.fiscalQr?.payload).toBe(payload);
  });

  it('captions the code plainly, in the document\'s language', () => {
    const ar = withFiscalQr(buildInvoiceDocument(source, context('ar'), 'A4'), payload);
    const en = withFiscalQr(buildInvoiceDocument(source, context('en'), 'A4'), payload);
    expect(ar.fiscalQr?.caption).toBe(labelsFor('ar').qrCaption);
    expect(en.fiscalQr?.caption).toBe(labelsFor('en').qrCaption);
    expect(ar.fiscalQr?.caption).toBe('رمز الاستجابة السريعة');
    expect(en.fiscalQr?.caption).toBe('QR code');
  });

  it('never puts a regulatory claim in the caption the printer chooses', () => {
    // The caption is the one thing a person reads before scanning. A claim about
    // verification, or a named authority, is the fiscal lane's to make, not ours.
    for (const locale of ['ar', 'en'] as const) {
      const caption = labelsFor(locale).qrCaption;
      expect(caption).not.toMatch(/ZATCA|هيئة|التحقق|verified|valid/i);
    }
  });

  it('prints the same payload on both papers, because it is one document path', () => {
    const slip = withFiscalQr(buildReceiptDocument(source, context('ar')), payload);
    const sheet = withFiscalQr(buildInvoiceDocument(source, context('ar'), 'A4'), payload);
    expect(slip.paper).toBe('80mm');
    expect(sheet.paper).toBe('A4');
    expect(slip.fiscalQr).toEqual(sheet.fiscalQr);
  });

  it('leaves the document alone when there is no payload', () => {
    const plain = buildInvoiceDocument(source, context('ar'), 'A4');
    const noPayload = withFiscalQr(plain);
    const blank = withFiscalQr(plain, '   ');
    expect(noPayload.fiscalQr).toBeUndefined();
    expect(blank.fiscalQr).toBeUndefined();
    expect(noPayload.id).toBe(plain.id);
  });

  it('takes a caption from the caller when it has one', () => {
    const document = withFiscalQr(buildInvoiceDocument(source, context('en'), 'A4'), payload, 'Scan for details');
    expect(document.fiscalQr?.caption).toBe('Scan for details');
  });
});
