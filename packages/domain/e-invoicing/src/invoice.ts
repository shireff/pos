/**
 * Issuing and verifying a stamped ZATCA invoice (docs/Zatca.md §4, §5).
 *
 * The order is fixed by the specification and by what depends on what:
 *
 *   1. Build the invoice tree (no QR, no signature).
 *   2. Hash it: strip the signature extension, the QR reference and any
 *      `cac:Signature`, canonicalise, SHA-256, Base64.
 *   3. Sign that hash (ECDSA over secp256k1 with SHA-256) — this is the stamp.
 *   4. Build the QR from the hash and the signature, and insert it.
 *   5. Insert the XAdES signature block, whose digest is the same hash.
 *
 * Step 4 depends on step 3 and step 5 on step 2, which is why the QR cannot be
 * part of what is hashed: it did not exist when the hash was taken. That is also
 * why ZATCA can replace the QR during clearance without breaking the stamp.
 *
 * Verification runs the same steps backwards from the stored XML alone, so a
 * test can prove the bytes that were signed are the bytes that are stored.
 */
import { base64FromBytes, bytesFromBase64, decodeQrPayload, encodeQrPayload } from './qr';
import type { InvoiceCrypto, SigningMaterial } from './signing';
import type { SignedInvoice, InvoiceVerification, ZatcaInvoiceInput } from './types';
import {
  SIGNATURE_NAMESPACES,
  assertQrFits,
  buildInvoiceDocument,
  invoiceDateTime,
  readQrPayload,
  withQrReference,
  withSignatureExtension,
} from './ubl';
import {
  canonicalize,
  childOf,
  childText,
  childrenOf,
  findAll,
  isElement,
  ownText,
  parseXml,
  serializeDocument,
  stripForHash,
  textContent,
  type XmlElement,
  type XmlNode,
} from './xml';

/** Base64 SHA-256 of the canonical invoice content. */
export function invoiceHashOf(xml: string | XmlElement, crypto: InvoiceCrypto): string {
  const root = typeof xml === 'string' ? parseXml(xml) : xml;
  const canonical = canonicalize(stripForHash(root));
  return base64FromBytes(crypto.sha256(new TextEncoder().encode(canonical)));
}

/** The canonical bytes a signature is taken over: the invoice, minus the stamp. */
export function canonicalContentBytes(xml: string | XmlElement): Uint8Array {
  const root = typeof xml === 'string' ? parseXml(xml) : xml;
  return new TextEncoder().encode(canonicalize(stripForHash(root)));
}

/** The invoice hash as bytes. */
export function invoiceHashBytes(xml: string | XmlElement, crypto: InvoiceCrypto): Uint8Array {
  return crypto.sha256(canonicalContentBytes(xml));
}

/**
 * The digest carried for the SignedProperties reference.
 *
 * ZATCA's own sample invoices carry the Base64 of the *hex* SHA-256 here, not
 * the Base64 of the digest, which is why this value is 88 characters where the
 * invoice digest is 44. docs/Zatca.md §5 records it; matching the sample is what
 * keeps the signature acceptable to ZATCA's validator.
 */
export function signedPropertiesDigest(signedProperties: XmlElement, crypto: InvoiceCrypto): string {
  const scope = new Map([
    ['ds', SIGNATURE_NAMESPACES['xmlns:ds']],
    ['xades', SIGNATURE_NAMESPACES['xmlns:xades']],
  ]);
  const canonical = canonicalize(signedProperties, scope);
  const digest = crypto.sha256(new TextEncoder().encode(canonical));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return base64FromBytes(new TextEncoder().encode(hex));
}

/** `YYYY-MM-DDTHH:MM:SS` — the form XAdES `SigningTime` takes in ZATCA samples. */
function signingTimeValue(instant: string): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) throw new Error(`signingTime: "${instant}" is not a valid instant`);
  return date.toISOString().slice(0, 19);
}

function element(name: string, text?: string, attributes?: Record<string, string>): XmlElement {
  return text === undefined ? { name, attributes } : { name, attributes, text };
}

/** The XAdES signed properties: who signed, when, with which certificate. */
function buildSignedProperties(input: {
  readonly signingTime: string;
  readonly certificateDigestBase64: string;
  readonly issuerDn: string;
  readonly serialHex: string;
}): XmlElement {
  return {
    name: 'xades:SignedProperties',
    attributes: { Id: 'xadesSignedProperties' },
    children: [
      {
        name: 'xades:SignedSignatureProperties',
        children: [
          element('xades:SigningTime', input.signingTime),
          {
            name: 'xades:SigningCertificate',
            children: [
              {
                name: 'xades:Cert',
                children: [
                  {
                    name: 'xades:CertDigest',
                    children: [
                      element('ds:DigestMethod', undefined, { Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }),
                      element('ds:DigestValue', input.certificateDigestBase64),
                    ],
                  },
                  {
                    name: 'xades:IssuerSerial',
                    children: [
                      element('ds:X509IssuerName', input.issuerDn),
                      element('ds:X509SerialNumber', String(BigInt(`0x${input.serialHex}`))),
                    ],
                  },
                ],
              },
            ],
          },
          {
            name: 'xades:SignaturePolicyIdentifier',
            children: [
              {
                name: 'xades:SignaturePolicyId',
                children: [
                  {
                    name: 'xades:SigPolicyId',
                    children: [
                      element('xades:Identifier', 'urn:oasis:names:specification:ubl:profile:bill:1.0'),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: 'xades:SignedDataObjectProperties',
        children: [
          {
            name: 'xades:DataObjectFormat',
            attributes: { ObjectReference: '#invoiceSignedData' },
            children: [element('xades:MimeType', 'text/xml')],
          },
        ],
      },
    ],
  };
}

/**
 * Builds the whole `ext:UBLExtensions` block around a signature.
 *
 * The block carries the certificate chain as ZATCA requires: the stamping
 * certificate first, then the intermediates up to the trust anchor, so a
 * verifier can build the path without asking the CA.
 */
function buildSignatureExtension(input: {
  readonly invoiceHash: string;
  readonly signedProperties: XmlElement;
  readonly signedPropertiesDigest: string;
  readonly signatureValueBase64: string;
  readonly certificateDerBase64: string;
  readonly chainDerBase64: readonly string[];
}): XmlElement {
  const references: XmlElement[] = [
    {
      name: 'ds:Reference',
      attributes: { Id: 'invoiceSignedData', URI: '' },
      children: [
        {
          name: 'ds:Transforms',
          children: [
            {
              name: 'ds:Transform',
              attributes: { Algorithm: 'http://www.w3.org/TR/1999/REC-xpath-19991116' },
              children: [element('ds:XPath', 'not(//ancestor-or-self::ext:UBLExtensions)')],
            },
            {
              name: 'ds:Transform',
              attributes: { Algorithm: 'http://www.w3.org/TR/1999/REC-xpath-19991116' },
              children: [element('ds:XPath', 'not(//ancestor-or-self::cac:Signature)')],
            },
            {
              name: 'ds:Transform',
              attributes: { Algorithm: 'http://www.w3.org/TR/1999/REC-xpath-19991116' },
              children: [element('ds:XPath', "not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])")],
            },
            {
              name: 'ds:Transform',
              attributes: { Algorithm: 'http://www.w3.org/2006/12/xml-c14n11' },
            },
          ],
        },
        element('ds:DigestMethod', undefined, { Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }),
        element('ds:DigestValue', input.invoiceHash),
      ],
    },
    {
      name: 'ds:Reference',
      attributes: { Type: 'http://www.w3.org/2000/09/xmldsig#SignatureProperties', URI: '#xadesSignedProperties' },
      children: [
        element('ds:DigestMethod', undefined, { Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }),
        element('ds:DigestValue', input.signedPropertiesDigest),
      ],
    },
  ];

  const certificates = [input.certificateDerBase64, ...input.chainDerBase64].map((certificate) =>
    element('ds:X509Certificate', certificate),
  );

  const signature: XmlElement = {
    name: 'ds:Signature',
    attributes: { 'xmlns:ds': SIGNATURE_NAMESPACES['xmlns:ds'], Id: 'signature' },
    children: [
      {
        name: 'ds:SignedInfo',
        children: [
          element('ds:CanonicalizationMethod', undefined, { Algorithm: 'http://www.w3.org/2006/12/xml-c14n11' }),
          element('ds:SignatureMethod', undefined, { Algorithm: 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256' }),
          ...references,
        ],
      },
      element('ds:SignatureValue', input.signatureValueBase64),
      {
        name: 'ds:KeyInfo',
        children: [{ name: 'ds:X509Data', children: certificates }],
      },
      {
        name: 'ds:Object',
        children: [
          {
            name: 'xades:QualifyingProperties',
            attributes: { 'xmlns:xades': SIGNATURE_NAMESPACES['xmlns:xades'], Target: 'signature' },
            children: [input.signedProperties],
          },
        ],
      },
    ],
  };

  return {
    name: 'ext:UBLExtensions',
    children: [
      {
        name: 'ext:UBLExtension',
        children: [
          element('ext:ExtensionURI', 'urn:oasis:names:specification:ubl:dsig:enveloped:xades'),
          {
            name: 'ext:ExtensionContent',
            children: [
              {
                name: 'sig:UBLDocumentSignatures',
                attributes: {
                  'xmlns:sig': SIGNATURE_NAMESPACES['xmlns:sig'],
                  'xmlns:sac': SIGNATURE_NAMESPACES['xmlns:sac'],
                  'xmlns:sbc': SIGNATURE_NAMESPACES['xmlns:sbc'],
                },
                children: [
                  {
                    name: 'sac:SignatureInformation',
                    children: [
                      element('cbc:ID', 'urn:oasis:names:specification:ubl:signature:1'),
                      element('sbc:ReferencedSignatureID', 'urn:oasis:names:specification:ubl:signature:Invoice'),
                      signature,
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** Finds the `ds:SignedInfo` element and the namespace scope it sits in. */
function findSignedInfo(root: XmlElement): { element: XmlElement; scope: Map<string, string> } | null {
  const walk = (node: XmlElement, scope: Map<string, string>): { element: XmlElement; scope: Map<string, string> } | null => {
    for (const child of childrenOf(node)) {
      const next = new Map(scope);
      for (const [name, value] of Object.entries(child.attributes ?? {})) {
        if (name === 'xmlns') next.set('', value);
        else if (name.startsWith('xmlns:')) next.set(name.slice(6), value);
      }
      if (child.name === 'ds:SignedInfo') return { element: child, scope: next };
      const found = walk(child, next);
      if (found) return found;
    }
    return null;
  };
  return walk(root, new Map());
}

/**
 * Signs an invoice.
 *
 * Everything the stamp commits to comes from the invoice itself, so the returned
 * XML is self-contained: a verifier needs the document and nothing else.
 */
export function buildSignedInvoice(
  input: ZatcaInvoiceInput,
  material: SigningMaterial,
  crypto: InvoiceCrypto,
): SignedInvoice {
  const unsigned = buildInvoiceDocument(input);
  const content = canonicalContentBytes(unsigned);
  const invoiceHash = base64FromBytes(crypto.sha256(content));

  const signatureDer = crypto.sign(content, material.privateKeyPem, 'der');
  const signatureP1363 = crypto.sign(content, material.privateKeyPem, 'p1363');

  const { timestamp } = invoiceDateTime(input.issuedAt, input.timeZone);
  const qr = encodeQrPayload({
    sellerName: input.seller.name,
    vatNumber: input.seller.vatNumber,
    timestamp,
    totalWithVat: formatAmount(input.totals.taxInclusiveHalalas),
    vatTotal: formatAmount(input.totals.taxHalalas),
    invoiceHash,
    signature: base64FromBytes(signatureP1363),
    publicKey: crypto.publicKeyRawBase64(material.privateKeyPem),
    // Tag 9 is only defined for simplified invoices: on a standard invoice ZATCA
    // itself stamps the document during clearance.
    certificateSignature: input.kind === 'simplified' ? material.certificate.signatureBase64 : undefined,
  });
  assertQrFits(qr);

  const signedProperties = buildSignedProperties({
    signingTime: signingTimeValue(material.signingTime ?? input.issuedAt),
    certificateDigestBase64: base64FromBytes(crypto.sha256(bytesFromBase64(material.certificate.derBase64))),
    issuerDn: material.certificate.issuerDn,
    serialHex: material.certificate.serialHex,
  });
  const propertiesDigest = signedPropertiesDigest(signedProperties, crypto);

  // The SignedInfo digest and the signature value are mutually dependent only in
  // one direction: the digest is over the invoice, which is already fixed.
  const withQr = withQrReference(unsigned, qr);
  const draft = withSignatureExtension(
    withQr,
    buildSignatureExtension({
      invoiceHash,
      signedProperties,
      signedPropertiesDigest: propertiesDigest,
      signatureValueBase64: '',
      certificateDerBase64: material.certificate.derBase64,
      chainDerBase64: material.certificate.chainDerBase64,
    }),
  );
  const signedInfo = findSignedInfo(draft);
  if (!signedInfo) throw new Error('buildSignedInvoice: the signature block has no SignedInfo');
  const signedInfoBytes = new TextEncoder().encode(canonicalize(signedInfo.element, signedInfo.scope));
  const signatureValue = base64FromBytes(crypto.sign(signedInfoBytes, material.privateKeyPem, 'der'));

  const withValue = replaceSignatureValue(draft, signatureValue);
  return { xml: serializeDocument(withValue), invoiceHash, qr, signature: base64FromBytes(signatureDer) };
}

/** Replaces the empty `ds:SignatureValue` with the computed signature. */
function replaceSignatureValue(root: XmlElement, value: string): XmlElement {
  const rewrite = (node: XmlElement): XmlElement => ({
    ...node,
    children: (node.children ?? []).map((child): XmlNode => {
      if (!isElement(child)) return child;
      if (child.name === 'ds:SignatureValue') return { ...child, text: value };
      return rewrite(child);
    }),
  });
  return rewrite(root);
}

function formatAmount(halalas: number): string {
  const value = Math.trunc(halalas);
  const whole = Math.floor(Math.abs(value) / 100);
  const cents = Math.abs(value) % 100;
  return `${value < 0 ? '-' : ''}${whole}.${String(cents).padStart(2, '0')}`;
}

/**
 * Verifies a stored invoice against its own signature.
 *
 * This is the check the shop's records rest on: if someone edits an amount in a
 * stored invoice, the recomputed hash no longer matches the digest inside the
 * signature, and the signature does not verify either. The QR is checked against
 * the same hash, so a QR that does not belong to this document is reported too.
 */
export function verifyInvoice(xml: string, crypto: InvoiceCrypto): InvoiceVerification {
  const problems: string[] = [];
  const root = parseXml(xml);
  const recomputed = invoiceHashOf(root, crypto);

  const signature = findAll(root, 'ds:Signature')[0];
  if (!signature) {
    return { valid: false, invoiceHash: recomputed, signedHash: '', qrMatches: false, problems: ['The invoice carries no signature.'] };
  }

  const references = findAll(signature, 'ds:Reference');
  const invoiceReference = references.find((reference) => reference.attributes?.Id === 'invoiceSignedData');
  const signedHash = invoiceReference ? (childText(invoiceReference, 'ds:DigestValue') ?? '') : '';
  if (!signedHash) problems.push('The signature carries no digest for the invoice.');
  else if (signedHash !== recomputed) {
    problems.push('The stored invoice does not match the hash its signature commits to: the document has been edited.');
  }

  const certificateBase64 = textContent(findAll(signature, 'ds:X509Certificate')[0]);
  const signatureValue = childText(signature, 'ds:SignatureValue');
  const signedInfo = findSignedInfo(root);
  if (!certificateBase64) problems.push('The signature carries no certificate.');
  if (!signatureValue) problems.push('The signature carries no value.');
  if (certificateBase64 && signatureValue && signedInfo) {
    try {
      const publicKeyPem = crypto.publicKeyPemFromCertificate(certificateBase64);
      const signedInfoBytes = new TextEncoder().encode(canonicalize(signedInfo.element, signedInfo.scope));
      if (!crypto.verify(signedInfoBytes, bytesFromBase64(signatureValue), publicKeyPem)) {
        problems.push('The signature value does not verify against the certificate in the document.');
      }
    } catch (error) {
      problems.push(`The signature could not be verified: ${(error as Error).message}`);
    }
  }

  // The QR must carry this invoice's hash and a signature that verifies.
  let qrMatches = false;
  const qr = readQrPayload(root);
  if (!qr) {
    problems.push('The invoice carries no QR code.');
  } else {
    try {
      const tags = decodeQrPayload(qr);
      const byTag = new Map(tags.map((tag) => [tag.tag, tag.value]));
      const hashTag = byTag.get(6);
      qrMatches = hashTag === recomputed;
      if (!qrMatches) problems.push('The QR carries a different invoice hash.');
      const qrSignature = byTag.get(7);
      const qrKey = byTag.get(8);
      if (qrSignature && qrKey && certificateBase64) {
        const publicKeyPem = crypto.publicKeyPemFromCertificate(certificateBase64);
        const publicKeyRaw = crypto.publicKeyRawFromPem(publicKeyPem);
        if (base64FromBytes(publicKeyRaw) !== qrKey) {
          problems.push('The QR carries a different public key from the certificate.');
        }
        if (!crypto.verify(canonicalContentBytes(root), bytesFromBase64(qrSignature), publicKeyPem, 'p1363')) {
          problems.push('The QR signature does not verify.');
        }
      }
    } catch (error) {
      problems.push(`The QR could not be read: ${(error as Error).message}`);
    }
  }

  return { valid: problems.length === 0, invoiceHash: recomputed, signedHash, qrMatches, problems };
}

/** Reads the invoice number out of a stored document. */
export function invoiceNumberOf(xml: string): string | undefined {
  return childText(parseXml(xml), 'cbc:ID');
}

/** Reads the QR payload out of a stored document. */
export function qrOf(xml: string): string | null {
  return readQrPayload(parseXml(xml));
}

/** Concatenated text of an element, exported for the API's response shaping. */
export { ownText } from './xml';
