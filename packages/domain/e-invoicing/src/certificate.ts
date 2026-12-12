/**
 * The bits of a DER certificate the stamp needs.
 *
 * ZATCA's QR tag 9 carries the CA's signature over the stamping certificate, and
 * the XAdES `IssuerSerial` carries the certificate's issuer and serial. Node's
 * `crypto.X509Certificate` exposes the issuer, the serial and the public key but
 * not the signature value, so the outer `Certificate ::= SEQUENCE` is read here
 * directly. That is three DER reads, not a certificate parser.
 */

export interface DerElement {
  /** The element's tag byte. */
  readonly tag: number;
  /** Offset of the first content byte. */
  readonly contentStart: number;
  /** Offset just past the last content byte. */
  readonly contentEnd: number;
  /** Offset just past the element. */
  readonly end: number;
}

/** Reads one DER element starting at `offset`. */
export function readDer(bytes: Uint8Array, offset: number): DerElement {
  if (offset >= bytes.length) throw new Error('readDer: offset past the end of the buffer');
  const tag = bytes[offset];
  let cursor = offset + 1;
  const first = bytes[cursor++];
  if (first === undefined) throw new Error('readDer: truncated length');
  let length = first;
  if (first & 0x80) {
    const count = first & 0x7f;
    if (count === 0 || count > 4) throw new Error('readDer: unsupported length form');
    length = 0;
    for (let i = 0; i < count; i++) {
      const byte = bytes[cursor++];
      if (byte === undefined) throw new Error('readDer: truncated length');
      length = length * 256 + byte;
    }
  }
  const contentStart = cursor;
  const contentEnd = contentStart + length;
  if (contentEnd > bytes.length) throw new Error('readDer: element runs past the end of the buffer');
  return { tag, contentStart, contentEnd, end: contentEnd };
}

/**
 * The CA's signature over a certificate, as the bytes DER carries.
 *
 * `Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue BIT STRING }`,
 * so the value is the third child's content minus its unused-bits byte.
 */
export function certificateSignature(der: Uint8Array): Uint8Array {
  const certificate = readDer(der, 0);
  if (certificate.tag !== 0x30) throw new Error('certificateSignature: not a DER SEQUENCE');
  const tbs = readDer(der, certificate.contentStart);
  const algorithm = readDer(der, tbs.end);
  const signature = readDer(der, algorithm.end);
  if (signature.tag !== 0x03) throw new Error('certificateSignature: signatureValue is not a BIT STRING');
  const unusedBits = der[signature.contentStart];
  if (unusedBits !== 0) throw new Error('certificateSignature: unexpected unused bits in the signature');
  return der.subarray(signature.contentStart + 1, signature.contentEnd);
}
