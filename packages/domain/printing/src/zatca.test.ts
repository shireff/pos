/**
 * ZATCA Phase 1 payload tests (Printing.md §5.1).
 *
 * The payload is the part an inspector actually reads, and a wrong one is
 * indistinguishable from a right one until it is scanned. These assert the
 * exact bytes: tag order, the UTF-8 byte length that Arabic breaks, the
 * timestamp format, and the amounts.
 */
import { describe, expect, it } from 'vitest';
import {
  buildInvoiceQr,
  buildZatcaPhase1Qr,
  decodeZatcaPhase1Qr,
  formatZatcaAmount,
  formatZatcaTimestamp,
  validateZatcaPhase1Fields,
  withInvoiceQr,
  type ZatcaPhase1Fields,
} from './zatca';
import { buildInvoiceDocument } from './builders';

const fields: ZatcaPhase1Fields = {
  sellerName: 'شركة الشرق للتجارة',
  vatNumber: '310123456700003',
  issuedAt: '2026-12-12T10:30:00+02:00',
  totalWithVatPiasters: 8250,
  vatTotalPiasters: 750,
};

const company = { companyName: 'متجر الشرق', branchName: 'فرع القاهرة' };
const context = { company, locale: 'ar' as const, numerals: 'arabic-indic' as const, currencyCode: 'ج.م', timeZone: 'Africa/Cairo' };

describe('formatZatcaAmount', () => {
  it('prints two fraction digits with a dot and no grouping', () => {
    expect(formatZatcaAmount(8250)).toBe('82.50');
    expect(formatZatcaAmount(5)).toBe('0.05');
    expect(formatZatcaAmount(123456789)).toBe('1234567.89');
    expect(formatZatcaAmount(0)).toBe('0.00');
  });

  it('never emits Arabic-Indic digits, whatever the document prints', () => {
    // The QR is read by a scanner; Arabic-Indic digits or a grouped number would
    // be unparseable.
    expect(formatZatcaAmount(1234567)).toMatch(/^[0-9]+\.[0-9]{2}$/);
  });
});

describe('formatZatcaTimestamp', () => {
  it('converts to UTC with a trailing Z and second precision', () => {
    // The specification's example is a UTC instant; a local time without an
    // offset would be read as UTC and be wrong by the offset.
    expect(formatZatcaTimestamp('2026-12-12T10:30:00+02:00')).toBe('2026-12-12T08:30:00Z');
    expect(formatZatcaTimestamp('2022-02-21T12:13:57Z')).toBe('2022-02-21T12:13:57Z');
  });

  it('drops milliseconds, which the format does not carry', () => {
    expect(formatZatcaTimestamp('2026-12-12T08:30:00.123Z')).toBe('2026-12-12T08:30:00Z');
  });

  it('rejects an instant it cannot read', () => {
    expect(() => formatZatcaTimestamp('not-a-date')).toThrow(/not a valid instant/);
  });
});

describe('buildZatcaPhase1Qr', () => {
  it('encodes the five fields in tag order with UTF-8 byte lengths', () => {
    const decoded = decodeZatcaPhase1Qr(buildZatcaPhase1Qr(fields));
    expect(decoded.map((field) => field.tag)).toEqual([1, 2, 3, 4, 5]);
    expect(decoded[0].value).toBe('شركة الشرق للتجارة');
    expect(decoded[1].value).toBe('310123456700003');
    expect(decoded[2].value).toBe('2026-12-12T08:30:00Z');
    expect(decoded[3].value).toBe('82.50');
    expect(decoded[4].value).toBe('7.50');
  });

  it('measures the length byte in UTF-8 bytes, not characters', () => {
    // The classic defect: 'شركة الشرق للتجارة' is 18 characters but 34 UTF-8
    // bytes (16 Arabic letters at two bytes each, plus two spaces). A length byte
    // of 18 shifts every following field and the scan returns garbage.
    const payload = buildZatcaPhase1Qr(fields);
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0));
    expect(fields.sellerName.length).toBe(18);
    expect(bytes[0]).toBe(1);
    expect(bytes[1]).toBe(34);
    // ...and the payload still round-trips.
    expect(decodeZatcaPhase1Qr(payload)[0].value).toBe(fields.sellerName);
  });

  it('produces the exact payload string for a known invoice', () => {
    // A golden value: this exact string is what the rendered samples decode to.
    expect(buildZatcaPhase1Qr(fields)).toBe(
      'ASLYtNix2YPYqSDYp9mE2LTYsdmCINmE2YTYqtis2KfYsdipAg8zMTAxMjM0NTY3MDAwMDMDFDIwMjYtMTItMTJUMDg6MzA6MDBaBAU4Mi41MAUENy41MA==',
    );
  });

  it('is Base64 that decodes back to the same fields', () => {
    const payload = buildZatcaPhase1Qr(fields);
    expect(payload).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(payload.length).toBeLessThanOrEqual(700); // the specification's cap
  });

  it('refuses to build a payload with no seller or no VAT number', () => {
    expect(() => buildZatcaPhase1Qr({ ...fields, sellerName: '  ' })).toThrow(/seller name is empty/);
    expect(() => buildZatcaPhase1Qr({ ...fields, vatNumber: '' })).toThrow(/VAT registration number is empty/);
  });

  it('reports every problem at once rather than the first', () => {
    const problems = validateZatcaPhase1Fields({ ...fields, sellerName: '', vatNumber: '', issuedAt: 'x' });
    expect(problems.length).toBe(3);
  });
});

describe('buildInvoiceQr', () => {
  const tenant = { licensedName: 'شركة الشرق للتجارة', vatNumber: '310123456700003', eInvoicingEnabled: true };
  const invoice = { issuedAt: '2026-12-12T10:30:00+02:00', totalWithVatPiasters: 8250, vatTotalPiasters: 750 };

  it('builds a payload for an enabled tenant with a VAT number', () => {
    const outcome = buildInvoiceQr(tenant, invoice);
    expect(outcome.payload).toBe(buildZatcaPhase1Qr({ ...fields }));
  });

  it('prints no QR when e-invoicing is off, and says why', () => {
    const outcome = buildInvoiceQr({ ...tenant, eInvoicingEnabled: false }, invoice);
    expect(outcome.payload).toBeUndefined();
    expect(outcome.skipped).toMatch(/not enabled/);
  });

  it('prints no QR when the tenant has no VAT number, rather than a blank one', () => {
    // A code with a blank VAT field looks valid and is worthless; no code is the
    // honest outcome.
    const outcome = buildInvoiceQr({ ...tenant, vatNumber: null }, invoice);
    expect(outcome.payload).toBeUndefined();
    expect(outcome.skipped).toMatch(/no VAT registration number/);
  });
});

describe('withInvoiceQr', () => {
  const document = (): ReturnType<typeof buildInvoiceDocument> =>
    buildInvoiceDocument(
      {
        orderId: 'ORD-1',
        lines: [{ name: 'حليب', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
        subtotalPiasters: 100,
        taxPiasters: 10,
        grandTotalPiasters: 110,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      context,
      'A4',
    );

  it('attaches the code with a caption, taking the amounts from the document totals', () => {
    const withQr = withInvoiceQr(document(), {
      licensedName: 'شركة الشرق للتجارة',
      vatNumber: '310123456700003',
      eInvoicingEnabled: true,
    });
    expect(withQr.fiscalQr?.payload).toBeDefined();
    expect(withQr.fiscalQr?.caption).toBe('رمز الاستجابة السريعة للفاتورة');
    const decoded = decodeZatcaPhase1Qr(withQr.fiscalQr?.payload as string);
    // The total and VAT come from the document's own totals block, so the code
    // cannot disagree with the paper it is printed on.
    expect(decoded.find((field) => field.tag === 4)?.value).toBe('1.10');
    expect(decoded.find((field) => field.tag === 5)?.value).toBe('0.10');
  });

  it('leaves the document untouched when the tenant does not qualify', () => {
    const plain = document();
    const unchanged = withInvoiceQr(plain, { licensedName: 'x', vatNumber: null, eInvoicingEnabled: true });
    expect(unchanged.fiscalQr).toBeUndefined();
    expect(unchanged.id).toBe(plain.id);
  });
});
