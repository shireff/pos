/**
 * ZATCA Phase 1 QR payload (Printing.md §5).
 *
 * Saudi simplified tax invoices must carry a QR whose content is a Base64
 * encoding of five Tag-Length-Value fields. Every one of those fields is local
 * data the POS already holds — seller name, VAT number, the invoice instant, the
 * total and the VAT — so the code can be printed today, with no integration, no
 * submission and no signing. Submission and cryptographic stamping are a
 * separate lane and will reuse this builder.
 *
 * Specification followed: ZATCA *Electronic Invoice Security Features
 * Implementation Standards*, v1.1 (2022-06-24), §4.1 "Structure of the QR code"
 * and Table 3 "QR Code content TLV field definitions", which is the version that
 * defines the Phase 1 payload. v1.2 (2023-05-19) elaborates the wording of tag 5
 * without changing the encoding, and adds the Phase 2 tags 6–9 which this
 * builder does not emit.
 *
 * The encoding rules, quoted from that section:
 *   - "Tag: the tag value ... stored in one byte"
 *   - "Length: the length of the byte array resulted from the UTF8 encoding of
 *     the field value. The length shall be stored in one byte."
 *   - "Value: the byte array resulting from the UTF8 encoding of the field value"
 *   - then Base64 of the assembled byte array, up to 700 characters.
 *
 * The length being the UTF-8 *byte* length is the detail that breaks naive
 * implementations: an Arabic seller name is longer in bytes than in characters,
 * so a `string.length` length byte produces a payload that scans to shifted
 * garbage. There is a test for exactly that.
 */

import type { PrintDocument } from './document';

/**
 * The tenant facts the QR is built from, resolved from tenant settings — never
 * from a screen argument. A screen that could pass these could print a code
 * carrying the wrong seller, and the printed code is what an inspector reads.
 */
export interface TenantFiscalIdentity {
  /** Licensed tenant name, which is what goes on the invoice as the seller. */
  readonly licensedName: string;
  /** VAT registration number from tenant settings, or null when not set. */
  readonly vatNumber: string | null;
  /** Whether e-invoicing (and therefore the QR) is switched on for this tenant. */
  readonly eInvoicingEnabled: boolean;
}

/** The invoice facts the QR needs, taken from the document itself. */
export interface ZatcaInvoiceFacts {
  readonly issuedAt: string;
  readonly totalWithVatPiasters: number;
  readonly vatTotalPiasters: number;
}

/** Either a payload, or why no QR should be printed. */
export type ZatcaQrOutcome =
  | { readonly payload: string; readonly skipped?: undefined }
  | { readonly payload?: undefined; readonly skipped: string };

/**
 * Decides whether this tenant's invoice carries a QR, and builds it.
 *
 * Returns a reason instead of throwing when the code should not be printed:
 * a tenant with e-invoicing off, or one with no VAT number, gets no QR and the
 * caller can say why. Printing a code with a blank or wrong VAT number would be
 * worse than printing none, because it looks valid.
 */
export function buildInvoiceQr(tenant: TenantFiscalIdentity, invoice: ZatcaInvoiceFacts): ZatcaQrOutcome {
  if (!tenant.eInvoicingEnabled) return { skipped: 'e-invoicing is not enabled for this tenant' };
  if (!tenant.vatNumber || tenant.vatNumber.trim() === '') {
    return { skipped: 'the tenant has no VAT registration number in its settings' };
  }
  try {
    return {
      payload: buildZatcaPhase1Qr({
        sellerName: tenant.licensedName,
        vatNumber: tenant.vatNumber,
        issuedAt: invoice.issuedAt,
        totalWithVatPiasters: invoice.totalWithVatPiasters,
        vatTotalPiasters: invoice.vatTotalPiasters,
      }),
    };
  } catch (error) {
    return { skipped: (error as Error).message };
  }
}

/**
 * Attaches the fiscal QR to a document when the tenant qualifies.
 *
 * The caption is printed under the code so a person knows what it is; the
 * payload itself is never shown, because it is machine-readable only.
 */
export function withInvoiceQr(document: PrintDocument, tenant: TenantFiscalIdentity): PrintDocument {
  const totals = document.body.type === 'items' ? document.body.totals : [];
  const grand = totals.find((row) => row.kind === 'grand-total')?.valuePiasters ?? 0;
  const vat = totals.find((row) => row.kind === 'tax')?.valuePiasters ?? 0;
  const outcome = buildInvoiceQr(tenant, {
    issuedAt: document.issuedAt,
    totalWithVatPiasters: grand,
    vatTotalPiasters: vat,
  });
  if (outcome.payload === undefined) return document;
  return {
    ...document,
    fiscalQr: { payload: outcome.payload, caption: document.locale === 'ar' ? 'رمز الاستجابة السريعة للفاتورة' : 'Invoice QR' },
  };
}

/** Tags 1–5 of the Phase 1 payload, in the order the specification lists them. */
export const ZATCA_TAGS = {
  sellerName: 1,
  vatNumber: 2,
  timestamp: 3,
  totalWithVat: 4,
  vatTotal: 5,
} as const;

/** The values a Phase 1 QR carries. */
export interface ZatcaPhase1Fields {
  /** Seller's name, tag 1. Printed and encoded as UTF-8. */
  readonly sellerName: string;
  /** Seller's VAT registration number, tag 2. */
  readonly vatNumber: string;
  /** Invoice instant, ISO-8601. Encoded as tag 3 in the ZATCA timestamp format. */
  readonly issuedAt: string;
  /** Invoice total including VAT, in piasters. Encoded as tag 4. */
  readonly totalWithVatPiasters: number;
  /** VAT total, in piasters. Encoded as tag 5. */
  readonly vatTotalPiasters: number;
}

/** One decoded TLV field, for tests and for reading a payload back. */
export interface ZatcaTlvField {
  readonly tag: number;
  readonly value: string;
}

/** Raised when the fields cannot form a valid payload. */
export class ZatcaPayloadError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'ZatcaPayloadError';
  }
}

/**
 * Encodes a number of piasters as the decimal string ZATCA expects: Latin
 * digits, a dot, exactly two fraction digits, and **no** thousands separator.
 *
 * The document's own numeral setting is deliberately ignored here. The QR is
 * read by a scanner, not by a person, and Arabic-Indic digits or a grouped
 * "١٢٬٣٤٥٫٦٧" would make the field unparseable.
 */
export function formatZatcaAmount(piasters: number): string {
  if (!Number.isFinite(piasters)) throw new ZatcaPayloadError(`amount must be finite, got ${piasters}`);
  const negative = piasters < 0;
  const absolute = Math.abs(Math.trunc(piasters));
  const whole = Math.floor(absolute / 100);
  const fraction = absolute % 100;
  return `${negative ? '-' : ''}${whole}.${String(fraction).padStart(2, '0')}`;
}

/**
 * Formats an instant the way tag 3 requires: ISO 8601 in UTC with a trailing Z,
 * second precision, e.g. `2022-02-21T12:13:57Z`.
 *
 * Converted to UTC explicitly rather than reusing the document's display
 * timezone: the specification's example is a UTC instant, and a local time with
 * no offset would be read as UTC by the verifier and be wrong by the offset.
 */
export function formatZatcaTimestamp(issuedAt: string): string {
  const date = new Date(issuedAt);
  if (Number.isNaN(date.getTime())) throw new ZatcaPayloadError(`timestamp "${issuedAt}" is not a valid instant`);
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Encodes one TLV tuple: tag byte, UTF-8 byte length, UTF-8 value bytes. */
function encodeTlv(tag: number, value: string): number[] {
  const bytes = new TextEncoder().encode(value);
  if (tag < 1 || tag > 255) throw new ZatcaPayloadError(`tag ${tag} does not fit in one byte`);
  if (bytes.length > 255) {
    throw new ZatcaPayloadError(
      `field ${tag} is ${bytes.length} bytes when UTF-8 encoded, and the length must fit in one byte`,
    );
  }
  return [tag, bytes.length, ...bytes];
}

/** Base64 without depending on Buffer or btoa, so it runs in every shell. */
export function base64Encode(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = index + 1 < bytes.length ? bytes[index + 1] : undefined;
    const third = index + 2 < bytes.length ? bytes[index + 2] : undefined;
    out += alphabet[first >> 2];
    out += alphabet[((first & 0x03) << 4) | ((second ?? 0) >> 4)];
    out += second === undefined ? '=' : alphabet[((second & 0x0f) << 2) | ((third ?? 0) >> 6)];
    out += third === undefined ? '=' : alphabet[third & 0x3f];
  }
  return out;
}

/**
 * Builds the Phase 1 payload: the five TLV fields in tag order, Base64 encoded.
 *
 * This is the one function both the print service and the future submission lane
 * call, so the code printed on paper and the code sent to ZATCA cannot differ.
 */
export function buildZatcaPhase1Qr(fields: ZatcaPhase1Fields): string {
  const problems = validateZatcaPhase1Fields(fields);
  if (problems.length > 0) throw new ZatcaPayloadError(`cannot build a ZATCA QR: ${problems.join('; ')}`);

  const bytes: number[] = [
    ...encodeTlv(ZATCA_TAGS.sellerName, fields.sellerName),
    ...encodeTlv(ZATCA_TAGS.vatNumber, fields.vatNumber),
    ...encodeTlv(ZATCA_TAGS.timestamp, formatZatcaTimestamp(fields.issuedAt)),
    ...encodeTlv(ZATCA_TAGS.totalWithVat, formatZatcaAmount(fields.totalWithVatPiasters)),
    ...encodeTlv(ZATCA_TAGS.vatTotal, formatZatcaAmount(fields.vatTotalPiasters)),
  ];
  return base64Encode(new Uint8Array(bytes));
}

/**
 * Problems that make a payload invalid, empty when it is usable.
 *
 * Returned rather than thrown so a caller can decide to print without a QR and
 * say why, instead of printing a code that carries the wrong seller.
 */
export function validateZatcaPhase1Fields(fields: ZatcaPhase1Fields): string[] {
  const problems: string[] = [];
  if (fields.sellerName.trim() === '') problems.push('the seller name is empty');
  if (fields.vatNumber.trim() === '') problems.push('the VAT registration number is empty');
  if (fields.vatNumber.length > 255) problems.push('the VAT registration number is longer than 255 bytes');
  if (!Number.isFinite(fields.totalWithVatPiasters)) problems.push('the invoice total is not a number');
  if (!Number.isFinite(fields.vatTotalPiasters)) problems.push('the VAT total is not a number');
  if (Number.isNaN(new Date(fields.issuedAt).getTime())) problems.push(`the timestamp "${fields.issuedAt}" is not a valid instant`);
  return problems;
}

/**
 * Reads a payload back into its fields. Used by the tests and by the sample
 * verification, so the decoded bytes can be compared with what was intended
 * rather than trusted.
 */
export function decodeZatcaPhase1Qr(payload: string): ZatcaTlvField[] {
  const bytes = base64Decode(payload);
  const fields: ZatcaTlvField[] = [];
  let index = 0;
  while (index < bytes.length) {
    if (index + 1 >= bytes.length) throw new ZatcaPayloadError('the payload ends in the middle of a TLV header');
    const tag = bytes[index];
    const length = bytes[index + 1];
    const start = index + 2;
    const end = start + length;
    if (end > bytes.length) throw new ZatcaPayloadError(`field ${tag} claims ${length} bytes but the payload is shorter`);
    fields.push({ tag, value: new TextDecoder().decode(bytes.subarray(start, end)) });
    index = end;
  }
  return fields;
}

/** Base64 decoding, for reading a payload back. */
export function base64Decode(value: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = value.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes: number[] = [];
  for (let index = 0; index < clean.length; index += 4) {
    const chunk = [0, 1, 2, 3].map((offset) => {
      const char = clean[index + offset];
      return char === undefined ? -1 : alphabet.indexOf(char);
    });
    const [a, b, c, d] = chunk;
    bytes.push(((a << 2) | (b >> 4)) & 0xff);
    if (c >= 0) bytes.push(((b << 4) | (c >> 2)) & 0xff);
    if (d >= 0) bytes.push(((c << 6) | d) & 0xff);
  }
  return new Uint8Array(bytes);
}
