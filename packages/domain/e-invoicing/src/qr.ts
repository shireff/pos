/**
 * The ZATCA QR code payload (Security Features Implementation Standards v1.2 §4).
 *
 * The code is a Base64 string over a list of tag-length-value records, where the
 * tag is one byte, the length is one byte of UTF-8 byte count, and the value
 * follows. Two forms exist:
 *
 *   - Phase 1 (tags 1-5): seller name, VAT number, timestamp, total with VAT and
 *     the VAT total. This is what a shop can print before it has a certificate,
 *     and it is what an inspector's app can read.
 *   - Phase 2 (tags 1-9): the same five plus the invoice hash, the ECDSA
 *     signature of that hash, the public key, and (on simplified invoices) the
 *     CA's signature on the stamp.
 *
 * Byte formats of tags 6-9 are the one place the ZATCA documents disagree with
 * each other; docs/Zatca.md §5 records the disagreement and why this file
 * follows the published nine-tag sample rather than the literal wording.
 */
import { ZATCA_LIMITS } from './types';

/** The fields a QR code can carry, in tag order. */
export interface ZatcaQrFields {
  /** Tag 1: the seller's registered name. */
  readonly sellerName: string;
  /** Tag 2: the seller's 15-digit VAT number. */
  readonly vatNumber: string;
  /** Tag 3: issue timestamp, ISO 8601 (`2026-12-12T10:00:00Z`). */
  readonly timestamp: string;
  /** Tag 4: invoice total including VAT, two decimals. */
  readonly totalWithVat: string;
  /** Tag 5: the VAT total (BT-110), two decimals. */
  readonly vatTotal: string;
  /** Tag 6: Base64 invoice hash. Present once the invoice is stamped. */
  readonly invoiceHash?: string;
  /** Tag 7: Base64 ECDSA signature of the hash. */
  readonly signature?: string;
  /** Tag 8: Base64 public key of the stamping key. */
  readonly publicKey?: string;
  /** Tag 9: Base64 of the CA's signature on the stamp (simplified only). */
  readonly certificateSignature?: string;
}

/** One decoded record. */
export interface QrTag {
  readonly tag: number;
  readonly value: string;
}

const TAG_NAMES: Readonly<Record<number, string>> = {
  1: 'sellerName',
  2: 'vatNumber',
  3: 'timestamp',
  4: 'totalWithVat',
  5: 'vatTotal',
  6: 'invoiceHash',
  7: 'signature',
  8: 'publicKey',
  9: 'certificateSignature',
};

/**
 * Encodes the present fields as the TLV byte array.
 *
 * Fields are emitted in tag order and a missing field is simply absent: a
 * Phase 1 code stops at tag 5, and a code for a standard invoice stops at tag 8,
 * because tag 9 only exists for simplified documents.
 */
export function encodeTlv(fields: ZatcaQrFields): Uint8Array {
  const encoder = new TextEncoder();
  const out: number[] = [];
  const ordered: Array<[number, string | undefined]> = [
    [1, fields.sellerName],
    [2, fields.vatNumber],
    [3, fields.timestamp],
    [4, fields.totalWithVat],
    [5, fields.vatTotal],
    [6, fields.invoiceHash],
    [7, fields.signature],
    [8, fields.publicKey],
    [9, fields.certificateSignature],
  ];
  for (const [tag, value] of ordered) {
    if (value === undefined) continue;
    const bytes = encoder.encode(value);
    if (bytes.length > 255) {
      throw new Error(`encodeTlv: tag ${tag} is ${bytes.length} bytes; the length field is one byte`);
    }
    out.push(tag, bytes.length, ...bytes);
  }
  return Uint8Array.from(out);
}

/** The QR payload as it is printed: Base64 over the TLV bytes. */
export function encodeQrPayload(fields: ZatcaQrFields): string {
  const payload = encodeQrPayloadBytes(fields);
  if (payload.length > ZATCA_LIMITS.qrMaxCharacters) {
    throw new Error(
      `encodeQrPayload: ${payload.length} characters exceeds the ${ZATCA_LIMITS.qrMaxCharacters}-character QR limit`,
    );
  }
  return payload;
}

function encodeQrPayloadBytes(fields: ZatcaQrFields): string {
  return base64FromBytes(encodeTlv(fields));
}

/** Decodes a printed payload back to its records, for tests and the inspector view. */
export function decodeQrPayload(payload: string): QrTag[] {
  const bytes = bytesFromBase64(payload);
  const decoder = new TextDecoder();
  const tags: QrTag[] = [];
  let index = 0;
  while (index < bytes.length) {
    const tag = bytes[index];
    const length = bytes[index + 1];
    if (tag === undefined || length === undefined) {
      throw new Error('decodeQrPayload: truncated record header');
    }
    const value = bytes.subarray(index + 2, index + 2 + length);
    if (value.length !== length) throw new Error('decodeQrPayload: truncated record value');
    tags.push({ tag, value: decoder.decode(value) });
    index += 2 + length;
  }
  return tags;
}

/** The readable field name for a tag number. */
export function tagName(tag: number): string {
  return TAG_NAMES[tag] ?? `tag${tag}`;
}

/** Base64 encoding that works in Node and in a browser without Buffer. */
export function base64FromBytes(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Base64 decoding that works in Node and in a browser without Buffer. */
export function bytesFromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
