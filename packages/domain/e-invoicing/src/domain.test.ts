/**
 * The pieces the stamp rests on: the TLV payload, the XML round trip, the hash
 * transform, the queue's retry policy and the VAT number rule.
 */
import { describe, expect, it } from 'vitest';
import { decodeQrPayload, encodeQrPayload, encodeTlv } from './qr';
import { backoffMs, classifyResponse, isDue, nextAttemptAt, summariseSendUnsent } from './queue';
import { canonicalize, parseXml, serializeXml, stripForHash, canonicalInvoiceContent, findAll, textContent } from './xml';
import { buildInvoiceDocument, invoiceDateTime, readQrPayload, withQrReference } from './ubl';
import { formatHalalas, parseHalalas } from './money';
import { isValidVatNumber, vatNumberProblem } from './vat';
import { ZERO_PREVIOUS_INVOICE_HASH, type ZatcaInvoiceInput } from './types';

const sale: ZatcaInvoiceInput = {
  kind: 'simplified',
  invoiceNumber: 'INV-9',
  uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  issuedAt: '2026-12-12T10:00:00+03:00',
  timeZone: 'Asia/Riyadh',
  invoiceCounterValue: 3,
  previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
  currencyCode: 'SAR',
  seller: { name: 'Nady Market', vatNumber: '310975123400003' },
  lines: [
    { id: '1', name: 'Coffee', quantity: 1, unitPriceHalalas: 1000, lineExtensionHalalas: 1000, vatRate: 15, vatHalalas: 150, taxCategory: 'S' },
  ],
  totals: { taxExclusiveHalalas: 1000, taxHalalas: 150, taxInclusiveHalalas: 1150, payableHalalas: 1150 },
};

describe('the QR payload', () => {
  it('writes one tag byte, one length byte and the UTF-8 value', () => {
    const bytes = encodeTlv({ sellerName: 'AB', vatNumber: '310', timestamp: 'T', totalWithVat: '1.00', vatTotal: '0.15' });
    expect([...bytes]).toEqual([
      1, 2, 65, 66,
      2, 3, 51, 49, 48,
      3, 1, 84,
      4, 4, 49, 46, 48, 48,
      5, 4, 48, 46, 49, 53,
    ]);
  });

  it('counts bytes, not characters, for an Arabic seller name', () => {
    const bytes = encodeTlv({ sellerName: 'سوق', vatNumber: '1', timestamp: 'T', totalWithVat: '1.00', vatTotal: '0.15' });
    // Three Arabic letters are six UTF-8 bytes.
    expect(bytes[1]).toBe(6);
  });

  it('round-trips through Base64 and back', () => {
    const payload = encodeQrPayload({ sellerName: 'Nady Market', vatNumber: '310975123400003', timestamp: '2026-12-12T10:00:00Z', totalWithVat: '115.00', vatTotal: '15.00' });
    const tags = decodeQrPayload(payload);
    expect(tags.map((tag) => tag.tag)).toEqual([1, 2, 3, 4, 5]);
    expect(tags[0].value).toBe('Nady Market');
    expect(tags[4].value).toBe('15.00');
  });

  it('refuses a value that cannot fit a one-byte length', () => {
    expect(() => encodeQrPayload({ sellerName: 'x'.repeat(300), vatNumber: '1', timestamp: 'T', totalWithVat: '1.00', vatTotal: '0.15' })).toThrow(/one byte/);
  });
});

describe('the invoice XML', () => {
  const document = buildInvoiceDocument(sale);

  it('round-trips through the parser unchanged', () => {
    const text = serializeXml(document);
    expect(serializeXml(parseXml(text))).toBe(text);
  });

  it('puts the QR reference after the previous-invoice reference', () => {
    const withQr = withQrReference(document, 'PAYLOAD');
    const ids = findAll(withQr, 'cbc:ID').map((element) => textContent(element) ?? '');
    expect(ids.slice(0, 4)).toEqual(['INV-9', 'ICV', 'PIH', 'QR']);
    expect(readQrPayload(withQr)).toBe('PAYLOAD');
  });

  it('excludes the QR and the signature block from the hashed content', () => {
    const withQr = withQrReference(document, 'PAYLOAD');
    const canonical = canonicalInvoiceContent(withQr);
    expect(canonical).not.toContain('PAYLOAD');
    expect(canonical).not.toContain('UBLExtensions');
    // The rest of the document is still there.
    expect(canonical).toContain('INV-9');
    expect(canonical).toContain('310975123400003');
  });

  it('writes the issue date and time in the invoice zone', () => {
    const parts = invoiceDateTime('2026-12-12T22:30:00+03:00', 'Asia/Riyadh');
    expect(parts).toEqual({ date: '2026-12-12', time: '22:30:00', timestamp: '2026-12-12T22:30:00Z' });
  });

  it('leaves the buyer out of a simplified invoice and keeps it on a standard one', () => {
    expect(serializeXml(document)).not.toContain('AccountingCustomerParty');
    const standard = buildInvoiceDocument({ ...sale, kind: 'standard', buyer: { name: 'Riyadh Trading', vatNumber: '311111111100003' } });
    expect(serializeXml(standard)).toContain('<cac:AccountingCustomerParty');
  });

  it('refuses to strip a document whose root is a stripped element', () => {
    expect(() => stripForHash({ name: 'ext:UBLExtensions' })).toThrow(/root/);
  });

  it('canonicalises deterministically', () => {
    const once = canonicalize(document);
    expect(canonicalize(document)).toBe(once);
    expect(once.startsWith('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"')).toBe(true);
  });

  it('refuses a DOCTYPE rather than expanding entities', () => {
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><Invoice/>')).toThrow(/DOCTYPE/);
  });
});

describe('the submission queue', () => {
  it('backs off further after each attempt and then holds at an hour', () => {
    expect(backoffMs(0)).toBe(60_000);
    expect(backoffMs(1)).toBe(120_000);
    expect(backoffMs(4)).toBe(900_000);
    expect(backoffMs(20)).toBe(3_600_000);
  });

  it('never retries a sent or a rejected invoice', () => {
    expect(nextAttemptAt({ state: 'sent', attempts: 1 }, new Date())).toBeNull();
    expect(nextAttemptAt({ state: 'rejected', attempts: 1 }, new Date())).toBeNull();
    expect(isDue({ state: 'rejected', attempts: 1 }, new Date())).toBe(false);
  });

  it('holds an invoice until its next attempt is due', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    expect(isDue({ state: 'queued', attempts: 1, nextAttemptAt: '2026-12-12T10:01:00Z' }, now)).toBe(false);
    expect(isDue({ state: 'queued', attempts: 1, nextAttemptAt: '2026-12-12T09:59:00Z' }, now)).toBe(true);
  });

  it('treats an accepted document with warnings as sent', () => {
    const result = classifyResponse({
      status: 200,
      reported: true,
      validationResults: { status: 'WARNING', warningMessages: [{ code: 'BR-KSA-W-01', message: 'minor' }] },
    });
    expect(result.state).toBe('sent');
  });

  it('treats a business-rule error as a rejection and keeps the reason', () => {
    const result = classifyResponse({
      status: 400,
      validationResults: { status: 'ERROR', errorMessages: [{ code: 'BR-CO-15', message: 'totals do not match' }] },
    });
    expect(result.state).toBe('rejected');
    expect(result.rejection?.[0].code).toBe('BR-CO-15');
  });

  it('keeps an outage queued rather than failing the invoice', () => {
    expect(classifyResponse({ status: 503 }).state).toBe('queued');
    expect(classifyResponse({ status: 429 }).state).toBe('queued');
  });

  it('reports "already sent" when there was nothing to send', () => {
    expect(summariseSendUnsent([]).alreadySent).toBe(true);
    const result = summariseSendUnsent([{ state: 'sent' }, { state: 'rejected' }, { state: 'queued' }]);
    expect(result).toMatchObject({ attempted: 3, sent: 1, rejected: 1, stillQueued: 1, alreadySent: false });
  });
});

describe('VAT numbers', () => {
  it('accepts a 15-digit number that starts and ends with 3', () => {
    expect(isValidVatNumber('310975123400003')).toBe(true);
  });

  it('explains what is wrong with a number it refuses', () => {
    expect(vatNumberProblem('31097512340000')).toMatch(/15 digits/);
    expect(vatNumberProblem('410975123400003')).toMatch(/starts with 3/);
    expect(vatNumberProblem('310975123400004')).toMatch(/ends with 3/);
    expect(vatNumberProblem('31097512340000A')).toMatch(/digits only/);
  });
});

describe('money', () => {
  it('formats halalas with exactly two decimals', () => {
    expect(formatHalalas(11500)).toBe('115.00');
    expect(formatHalalas(5)).toBe('0.05');
    expect(formatHalalas(-150)).toBe('-1.50');
  });

  it('parses back without floating point', () => {
    expect(parseHalalas('115.00')).toBe(11500);
    expect(parseHalalas('0.05')).toBe(5);
    expect(() => parseHalalas('1.234')).toThrow();
  });
});

/**
 * The five-tag payload, pinned byte for byte.
 *
 * This is the form that prints on paper before a tenant has a certificate, and
 * the form the print lane already renders and decodes back from pixels. It is
 * pinned as a literal so that any change to the builder — or a swap of the
 * encoder underneath it — has to reproduce these exact bytes or fail.
 *
 * The Arabic seller name is the point of the case: its length byte is 13, the
 * UTF-8 byte count, not the 7 characters a naive `value.length` would give. Get
 * that wrong and every later tag shifts by six bytes and the code reads as
 * different fields with no error anywhere.
 */
describe('the five-tag payload', () => {
  const phaseOne = {
    sellerName: 'سوق ندى',
    vatNumber: '310975123400003',
    timestamp: '2026-12-12T10:00:00Z',
    totalWithVat: '115.00',
    vatTotal: '15.00',
  } as const;

  it('is byte-identical to the proven phase-1 encoding', () => {
    expect(encodeQrPayload(phaseOne)).toBe(
      'AQ3Ys9mI2YIg2YbYr9mJAg8zMTA5NzUxMjM0MDAwMDMDFDIwMjYtMTItMTJUMTA6MDA6MDBaBAYxMTUuMDAFBTE1LjAw',
    );
  });

  it('counts the Arabic name as 13 bytes and not 7 characters', () => {
    const bytes = encodeTlv(phaseOne);
    expect(bytes[0]).toBe(1);
    expect(bytes[1]).toBe(13);
    // The VAT tag therefore starts at byte 15, not at byte 9.
    expect(bytes[15]).toBe(2);
    expect(bytes[16]).toBe(15);
  });

  it('reads back to the same five fields, in order', () => {
    const tags = decodeQrPayload(encodeQrPayload(phaseOne));
    expect(tags).toEqual([
      { tag: 1, value: 'سوق ندى' },
      { tag: 2, value: '310975123400003' },
      { tag: 3, value: '2026-12-12T10:00:00Z' },
      { tag: 4, value: '115.00' },
      { tag: 5, value: '15.00' },
    ]);
  });
});
