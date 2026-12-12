/**
 * The PKCS#10 CSR ZATCA's onboarding takes (docs/Zatca.md §7).
 *
 * ZATCA publishes an OpenSSL configuration template rather than an API, so the
 * CSR has to be produced in code: the desktop install has no OpenSSL, and asking
 * a shopkeeper to run `openssl req` is not onboarding. Node has no CSR builder,
 * so this file encodes one — a DER writer and the one structure ZATCA defines.
 *
 * Everything here is fixed by ZATCA's table, not chosen: the subject RDNs, the
 * EGS identity in a `dirName` subjectAltName, the certificate template name that
 * distinguishes simulation from production, and the key usages. A CSR that
 * deviates is refused by the portal with "Invalid CSR distinguished name", which
 * gives a shop no clue what to fix.
 */

/** OIDs the CSR needs. */
export const CSR_OIDS = {
  /** ecdsa-with-SHA256. */
  signatureAlgorithm: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  surname: '2.5.4.5',
  country: '2.5.4.6',
  organization: '2.5.4.10',
  organizationalUnit: '2.5.4.11',
  title: '2.5.4.12',
  businessCategory: '2.5.4.15',
  registeredAddress: '2.5.4.26',
  userId: '0.9.2342.19200300.100.1.1',
  extensionRequest: '1.2.840.113549.1.9.14',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  /** Microsoft's certificate template name, used here to carry ZATCA's. */
  certificateTemplateName: '1.3.6.1.4.1.311.20.2',
} as const;

/** What the CSR is built from. */
export interface CsrSubject {
  /** ISO 3166-1 alpha-2; always `SA` for ZATCA. */
  readonly country: string;
  /** The taxpayer's registered name. */
  readonly organization: string;
  /** The branch, which ZATCA keeps as the organizational unit. */
  readonly organizationalUnit: string;
  /** The asset tracking number the taxpayer gives the solution unit. */
  readonly commonName: string;
  /** The 15-digit VAT number. */
  readonly vatNumber: string;
  /** `1-<solution>|2-<model>|3-<serial>`, ZATCA's EGS serial. */
  readonly egsSerial: string;
  /** The branch's national address. */
  readonly registeredAddress: string;
  /** The taxpayer's industry, e.g. `Retail`. */
  readonly businessCategory: string;
  /** `1100` = tax invoice and simplified both supported. */
  readonly invoiceTypeFlags: string;
  /** Production uses `ZATCA-Code-Signing`; simulation uses `PREZATCA-Code-Signing`. */
  readonly templateName: string;
}

/* ── DER writing ───────────────────────────────────────────────────────────── */

function encodeLength(length: number): Uint8Array {
  if (length < 0x80) return Uint8Array.of(length);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>>= 8;
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function tlv(tag: number, content: Uint8Array): Uint8Array {
  const length = encodeLength(content.length);
  const out = new Uint8Array(1 + length.length + content.length);
  out[0] = tag;
  out.set(length, 1);
  out.set(content, 1 + length.length);
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const utf8 = (value: string): Uint8Array => tlv(0x0c, new TextEncoder().encode(value));
const printable = (value: string): Uint8Array => tlv(0x13, new TextEncoder().encode(value));
const sequence = (...children: Uint8Array[]): Uint8Array => tlv(0x30, concat(children));
const set = (...children: Uint8Array[]): Uint8Array => tlv(0x31, concat(children));
const octetString = (content: Uint8Array): Uint8Array => tlv(0x04, content);
const context = (tagNumber: number, content: Uint8Array, constructed = true): Uint8Array =>
  tlv((constructed ? 0xa0 : 0x80) | tagNumber, content);
const integer = (value: number): Uint8Array => tlv(0x02, Uint8Array.of(value));
const bitString = (bytes: Uint8Array, unusedBits = 0): Uint8Array =>
  tlv(0x03, concat([Uint8Array.of(unusedBits), bytes]));

/** Encodes a dotted OID as its DER value. */
export function encodeOid(dotted: string): Uint8Array {
  const parts = dotted.split('.').map(Number);
  if (parts.length < 2 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
    throw new Error(`encodeOid: "${dotted}" is not an object identifier`);
  }
  const bytes: number[] = [parts[0] * 40 + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk: number[] = [part & 0x7f];
    let remaining = part >>> 7;
    while (remaining > 0) {
      chunk.unshift((remaining & 0x7f) | 0x80);
      remaining >>>= 7;
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Uint8Array.from(bytes));
}

/** One attribute type and value inside a relative distinguished name. */
function attribute(oid: string, value: Uint8Array): Uint8Array {
  return sequence(encodeOid(oid), value);
}

/** A `Name`: a sequence of single-attribute RDNs. */
function name(rdns: ReadonlyArray<[string, Uint8Array]>): Uint8Array {
  return sequence(...rdns.map(([oid, value]) => set(attribute(oid, value))));
}

/** One X.509 extension. */
function extension(oid: string, value: Uint8Array): Uint8Array {
  return sequence(encodeOid(oid), octetString(value));
}

/**
 * Builds the CSR.
 *
 * `sign` is injected so this file stays free of `node:crypto`: it takes the
 * CertificationRequestInfo bytes and returns a DER ECDSA-SHA256 signature.
 */
export function buildCsr(
  subject: CsrSubject,
  publicKeySpkiDer: Uint8Array,
  sign: (certificationRequestInfo: Uint8Array) => Uint8Array,
): Uint8Array {
  const subjectName = name([
    [CSR_OIDS.country, printable(subject.country)],
    [CSR_OIDS.organization, utf8(subject.organization)],
    [CSR_OIDS.organizationalUnit, utf8(subject.organizationalUnit)],
    [CSR_OIDS.commonName, utf8(subject.commonName)],
  ]);

  // ZATCA carries the EGS identity in a directoryName SAN, not in the subject.
  const alternativeName = name([
    [CSR_OIDS.surname, utf8(subject.egsSerial)],
    [CSR_OIDS.userId, utf8(subject.vatNumber)],
    [CSR_OIDS.title, utf8(subject.invoiceTypeFlags)],
    [CSR_OIDS.registeredAddress, utf8(subject.registeredAddress)],
    [CSR_OIDS.businessCategory, utf8(subject.businessCategory)],
  ]);

  // Exactly the two extensions ZATCA's own OpenSSL configuration puts in the
  // request, in its order: the certificate template first, then the subject
  // alternative name. basicConstraints and keyUsage belong on the certificate the
  // CA issues, not on the request; the gateway refuses a request carrying them
  // with a bare Invalid-CSR and no hint.
  const extensions = sequence(
    extension(CSR_OIDS.certificateTemplateName, printable(subject.templateName)),
    // dirName is a GeneralName with tag [4], explicitly tagged around the Name.
    extension(CSR_OIDS.subjectAltName, sequence(context(4, alternativeName))),
  );

  const extensionRequest = sequence(encodeOid(CSR_OIDS.extensionRequest), set(extensions));
  // attributes is `[0] IMPLICIT SET OF Attribute`, so the tag carries the set.
  const attributes = context(0, extensionRequest);

  const certificationRequestInfo = sequence(integer(0), subjectName, publicKeySpkiDer, attributes);
  const signature = sign(certificationRequestInfo);
  return sequence(certificationRequestInfo, sequence(encodeOid(CSR_OIDS.signatureAlgorithm)), bitString(signature));
}

/** The CSR as the PEM the Fatoora portal and API take. */
export function csrToPem(der: Uint8Array): string {
  let binary = '';
  for (const byte of der) binary += String.fromCharCode(byte);
  const base64 = btoa(binary);
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE REQUEST-----\n${lines.join('\n')}\n-----END CERTIFICATE REQUEST-----\n`;
}

/** The CSR as the Base64 body the compliance endpoint takes. */
export function csrToBase64(der: Uint8Array): string {
  let binary = '';
  for (const byte of der) binary += String.fromCharCode(byte);
  return btoa(binary);
}
