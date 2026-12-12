/**
 * The compliance checks ZATCA runs on a document before it will issue a
 * production certificate, and how much of each one can be proved on this machine
 * before anything leaves it.
 *
 * Two things are deliberate here.
 *
 * First, the sources. ZATCA does not publish a single numbered list of six
 * checks. What it publishes is what each document has to satisfy, spread across
 * the XML Implementation Standard, the Security Features Implementation
 * Standards and the Detailed Technical Guidelines. The six below are the
 * decomposition of those requirements into rules that can each be evaluated
 * against one document, and every one carries the document it came from. Where a
 * rule is only partly provable locally, `localCoverage` says so and the report
 * says it out loud rather than reporting a pass it did not earn.
 *
 * Second, the honesty of the result. A check that cannot run locally is reported
 * as not checked, never as passed: a green tick that means "we did not look" is
 * worse than no tick at all, because it is the tick that gets relied on.
 */
import { invoiceHashOf, verifyInvoice } from './invoice';
import { decodeQrPayload } from './qr';
import type { InvoiceCrypto } from './signing';
import { DOCUMENT_TYPE_CODES, type DocumentType, type ZatcaParty } from './types';
import { isValidVatNumber } from './vat';
import {
  childOf,
  childText,
  findAll,
  parseXml,
  textContent,
  type XmlElement,
} from './xml';

export type ComplianceCheckId =
  | 'syntax'
  | 'content-rules'
  | 'invoice-hash'
  | 'cryptographic-stamp'
  | 'qr'
  | 'pih-and-counter';

/** How much of a check this machine can decide on its own. */
export type LocalCoverage = 'full' | 'partial' | 'none';

export interface ComplianceCheckDefinition {
  readonly id: ComplianceCheckId;
  readonly name: string;
  /** The ZATCA document the requirement comes from, by name and section. */
  readonly source: string;
  readonly localCoverage: LocalCoverage;
  /** What the local rule proves, and what only ZATCA's answer can prove. */
  readonly note: string;
}

export const COMPLIANCE_CHECKS: readonly ComplianceCheckDefinition[] = [
  {
    id: 'syntax',
    name: 'XML well-formedness and UBL 2.1 structure',
    source:
      'ZATCA Electronic Invoice XML Implementation Standard v1.2, §4 "Validation", step 1 (syntax validation: well-formedness, UBL 2.1 element sequence, mandatory elements, element type definitions).',
    localCoverage: 'partial',
    note:
      'The local rule proves the document parses, is a UBL Invoice, and carries every element this document type must have. It does not validate against the XSD files themselves: ZATCA publishes the schemas with the SDK rather than as a downloadable pair, and none is vendored in this repository. A document that passes here can still be rejected on schema grounds.',
  },
  {
    id: 'content-rules',
    name: 'Content rules: EN 16931 subset and the KSA business rules',
    source:
      'ZATCA Electronic Invoice XML Implementation Standard v1.2, §4 step 2 (content validation: customized subset of EN 16931, then the KSA CIUS rules); rule identifiers from the ZATCA validation rules (BR-KSA-06, -27, -33, -40, -60; BR-CO-15 for the totals).',
    localCoverage: 'partial',
    note:
      'The local rule proves the rules this codebase implements: the 15-digit VAT number (BR-KSA-40), the invoice type code shape (BR-KSA-06), the presence of the counter (BR-KSA-33), of the QR (BR-KSA-27) and of the stamp (BR-KSA-60), and that the totals add up (BR-CO-15). It does not run ZATCA’s schematron, so the several hundred other KSA rules are unchecked here.',
  },
  {
    id: 'invoice-hash',
    name: 'Invoice hash',
    source:
      'E-invoicing Detailed Technical Guidelines v2, §5.1–5.2 (remove the signature extension, the QR reference and cac:Signature, canonicalise under C14N 11, SHA-256, Base64).',
    localCoverage: 'full',
    note:
      'Recomputed from the stored XML and compared with the digest the signature commits to, so an edited invoice is caught here rather than at ZATCA.',
  },
  {
    id: 'cryptographic-stamp',
    name: 'Cryptographic stamp (XAdES signature)',
    source:
      'Security Features Implementation Standards v1.2 (2023-05-19), §2.3.3 (structure of the stamp in XAdES) and requirement 17 (signature verification against the signing certificate’s public key); certificate profile in §2.2.2.',
    localCoverage: 'partial',
    note:
      'The local rule proves the ECDSA signature verifies over the invoice hash with the public key in the certificate carried in the signature, and that the certificate’s subject names the same VAT number as the seller on the invoice. It cannot prove the certificate was issued by ZATCA’s CA or that it is not revoked: that needs ZATCA’s chain and its revocation service, which is what their answer establishes.',
  },
  {
    id: 'qr',
    name: 'QR code fields',
    source:
      'Security Features Implementation Standards v1.2, chapter 3 (QR code specification, TLV, Base64, tags 1–5 mandatory and 6–9 from 1 January 2023); Developer Portal Manual, FAQ 5 and 6 (which QR fields are validated in each phase).',
    localCoverage: 'full',
    note:
      'Decoded from the Base64 payload the invoice carries and compared field by field with the invoice itself: seller name, VAT number, timestamp, total including VAT, and VAT amount.',
  },
  {
    id: 'pih-and-counter',
    name: 'Previous invoice hash and invoice counter',
    source:
      'Security Features Implementation Standards v1.2, chapter 3 (previous invoice hash specification); E-invoicing Detailed Technical Guidelines v2, §3.3.4 (the checks a unit must pass) with the counter rule BR-KSA-33.',
    localCoverage: 'partial',
    note:
      'The local rule proves the document carries the previous hash this branch expects and the counter value it was issued, and that the counter only moves forward. Whether ZATCA accepts that chain depends on the hashes it has already received from this branch, which is their answer, not ours.',
  },
];

export function findComplianceCheck(id: ComplianceCheckId): ComplianceCheckDefinition {
  const definition = COMPLIANCE_CHECKS.find((check) => check.id === id);
  if (!definition) throw new Error(`Unknown compliance check "${id}".`);
  return definition;
}

export interface ComplianceCheckInput {
  /** The exact XML that would be submitted. */
  readonly xml: string;
  /** The hash the caller believes this document has. */
  readonly invoiceHash: string;
  /** The Base64 QR payload the invoice carries. */
  readonly qr: string;
  readonly seller: ZatcaParty;
  readonly invoiceCounterValue: number;
  /** The counter this branch should be issuing next. */
  readonly expectedCounter: number;
  readonly previousInvoiceHash: string;
  /** The hash of the branch's last accepted invoice, or the zero hash. */
  readonly expectedPreviousInvoiceHash: string;
  /** VAT number in the subject of the certificate the invoice is stamped with. */
  readonly certificateVatNumber: string | null;
  readonly crypto: InvoiceCrypto;
  /** Invoice, credit note or debit note; defaults to an invoice. */
  readonly documentType?: import('./types').DocumentType;
}

export interface ComplianceFinding {
  readonly id: ComplianceCheckId;
  readonly name: string;
  readonly passed: boolean;
  /** What was checked, or why it failed, in the reader's terms. */
  readonly detail: string;
  readonly source: string;
}

export interface ComplianceReport {
  readonly passed: boolean;
  readonly findings: readonly ComplianceFinding[];
  /** Checks this machine could not decide, with the reason. */
  readonly notChecked: readonly { readonly id: ComplianceCheckId; readonly reason: string }[];
}

/**
 * Runs the six checks against one document.
 *
 * `passed` is only true when every check ran and every one of them passed. A
 * check that could not run makes the whole report not passed, so nothing can be
 * sent on the strength of a report with a hole in it.
 */
export function runLocalComplianceChecks(input: ComplianceCheckInput): ComplianceReport {
  const findings: ComplianceFinding[] = [];
  const notChecked: { id: ComplianceCheckId; reason: string }[] = [];

  const parsed = tryParse(input.xml);
  const verification = parsed ? safeVerify(input.xml, input.crypto) : null;

  findings.push(checkSyntax(parsed));
  findings.push(checkContentRules(parsed, input));
  findings.push(checkInvoiceHash(parsed, input, verification));
  findings.push(checkStamp(input, verification));
  findings.push(checkQr(parsed, input));
  findings.push(checkPihAndCounter(parsed, input));

  for (const definition of COMPLIANCE_CHECKS) {
    if (definition.localCoverage === 'none') {
      notChecked.push({ id: definition.id, reason: definition.note });
    }
  }

  return {
    passed: notChecked.length === 0 && findings.every((finding) => finding.passed),
    findings,
    notChecked,
  };
}

function finding(id: ComplianceCheckId, passed: boolean, detail: string): ComplianceFinding {
  const definition = findComplianceCheck(id);
  return { id, name: definition.name, passed, detail, source: definition.source };
}

function tryParse(xml: string): XmlElement | null {
  try {
    return parseXml(xml);
  } catch {
    return null;
  }
}

function safeVerify(xml: string, crypto: InvoiceCrypto) {
  try {
    return verifyInvoice(xml, crypto);
  } catch {
    return null;
  }
}

const MANDATORY_PATHS: readonly { path: string; what: string }[] = [
  { path: 'cbc:ID', what: 'the invoice number' },
  { path: 'cbc:UUID', what: 'the UUID' },
  { path: 'cbc:IssueDate', what: 'the issue date' },
  { path: 'cbc:IssueTime', what: 'the issue time' },
  { path: 'cbc:InvoiceTypeCode', what: 'the invoice type code' },
  { path: 'cac:AccountingSupplierParty', what: 'the seller' },
  { path: 'cac:LegalMonetaryTotal', what: 'the totals' },
];

function checkSyntax(root: XmlElement | null): ComplianceFinding {
  if (!root) return finding('syntax', false, 'The document is not well-formed XML.');
  if (root.name !== 'Invoice') {
    return finding('syntax', false, `The root element is <${root.name}>, not <Invoice>.`);
  }
  const missing = MANDATORY_PATHS.filter((entry) => !childOf(root, entry.path));
  if (missing.length > 0) {
    return finding('syntax', false, `Missing ${missing.map((entry) => entry.what).join(', ')}.`);
  }
  return finding(
    'syntax',
    true,
    'Well-formed, a UBL Invoice, and every mandatory element for this document type is present. The XSDs themselves are not run here.',
  );
}

function checkContentRules(root: XmlElement | null, input: ComplianceCheckInput): ComplianceFinding {
  if (!root) return finding('content-rules', false, 'No document to check.');
  const expectedTypeCode = DOCUMENT_TYPE_CODES[input.documentType ?? 'invoice'];
  const problems: string[] = [];

  if (!isValidVatNumber(input.seller.vatNumber)) {
    problems.push('The seller VAT number is not 15 digits starting and ending with 3 (BR-KSA-40).');
  }

  const typeElement = childOf(root, 'cbc:InvoiceTypeCode');
  const typeName = typeElement?.attributes?.name ?? '';
  if (!/^\d{7}$/.test(typeName)) {
    problems.push('The invoice type code carries no seven-digit NNPNESBCG subtype in its name attribute (BR-KSA-06).');
  }
  if (!typeElement || !/^\d{3}$/.test(textContent(typeElement) ?? '')) {
    problems.push('The invoice type code itself is missing or not a three-digit UBL code.');
  } else if (textContent(typeElement) !== expectedTypeCode) {
    problems.push(
      `The document is a ${expectedTypeCode === '388' ? 'tax invoice' : expectedTypeCode === '381' ? 'credit note' : 'debit note'} but carries type code ${textContent(typeElement)}.`,
    );
  }
  if (expectedTypeCode !== '388' && !childOf(root, 'cac:BillingReference')) {
    problems.push('A credit or debit note has to reference the document it corrects (cac:BillingReference).');
  }

  if (counterValueOf(root) === null) problems.push('The invoice carries no counter value (BR-KSA-33).');

  if (findAll(root, 'cac:AdditionalDocumentReference').every((reference) => textContent(childOf(reference, 'cbc:ID')) !== 'QR')) {
    problems.push('The document carries no QR reference (BR-KSA-27).');
  }

  if (findAll(root, 'ds:Signature').length === 0) {
    problems.push('The document carries no cryptographic stamp (BR-KSA-60).');
  }

  const arithmetic = totalsProblem(root);
  if (arithmetic) problems.push(arithmetic);

  if (problems.length > 0) return finding('content-rules', false, problems.join(' '));
  return finding(
    'content-rules',
    true,
    'The KSA rules this codebase implements pass: VAT number shape, type code shape, counter, QR and stamp present, and the totals add up.',
  );
}

/** Tax inclusive = tax exclusive + tax, to the halala (BR-CO-15). */
function totalsProblem(root: XmlElement): string | null {
  const totals = childOf(root, 'cac:LegalMonetaryTotal');
  if (!totals) return 'The document carries no totals.';
  const exclusive = halalas(childText(totals, 'cbc:TaxExclusiveAmount'));
  const inclusive = halalas(childText(totals, 'cbc:TaxInclusiveAmount'));
  const taxTotal = childOf(root, 'cac:TaxTotal');
  const tax = halalas(taxTotal ? childText(taxTotal, 'cbc:TaxAmount') : undefined);
  if (exclusive === null || inclusive === null || tax === null) {
    return 'The totals are missing or not decimal amounts.';
  }
  if (exclusive + tax !== inclusive) {
    return `The totals do not add up: ${exclusive} + ${tax} is not ${inclusive} (BR-CO-15).`;
  }
  return null;
}

function halalas(value: string | undefined): number | null {
  if (value === undefined || !/^-?\d+(\.\d{1,2})?$/.test(value.trim())) return null;
  return Math.round(Number(value) * 100);
}

function checkInvoiceHash(
  root: XmlElement | null,
  input: ComplianceCheckInput,
  verification: ReturnType<typeof verifyInvoice> | null,
): ComplianceFinding {
  if (!root) return finding('invoice-hash', false, 'No document to check.');
  let recomputed: string;
  try {
    recomputed = invoiceHashOf(root, input.crypto);
  } catch (error) {
    return finding('invoice-hash', false, `The hash could not be recomputed: ${messageOf(error)}`);
  }
  if (recomputed !== input.invoiceHash) {
    return finding(
      'invoice-hash',
      false,
      `The stored hash ${input.invoiceHash} is not the hash of this document (${recomputed}).`,
    );
  }
  if (!verification) return finding('invoice-hash', false, 'The signature could not be read.');
  if (verification.signedHash !== recomputed) {
    return finding(
      'invoice-hash',
      false,
      'The digest the signature commits to is not the hash of this document: the document has been edited.',
    );
  }
  return finding('invoice-hash', true, 'The hash recomputed from the stored XML is the digest the signature commits to.');
}

function checkStamp(
  input: ComplianceCheckInput,
  verification: ReturnType<typeof verifyInvoice> | null,
): ComplianceFinding {
  if (!verification) return finding('cryptographic-stamp', false, 'The signature could not be read.');
  if (!verification.valid) {
    return finding('cryptographic-stamp', false, verification.problems.join(' ') || 'The signature does not verify.');
  }
  if (input.certificateVatNumber && input.certificateVatNumber !== input.seller.vatNumber) {
    return finding(
      'cryptographic-stamp',
      false,
      `The certificate names VAT number ${input.certificateVatNumber} but the invoice sells as ${input.seller.vatNumber}.`,
    );
  }
  if (!input.certificateVatNumber) {
    return finding(
      'cryptographic-stamp',
      false,
      'The certificate carries no VAT number in its subject alternative name, so the stamp cannot be tied to the seller on this machine.',
    );
  }
  return finding(
    'cryptographic-stamp',
    true,
    'The ECDSA signature verifies over the invoice hash with the certificate in the signature, and the certificate names the seller’s VAT number.',
  );
}

function checkQr(root: XmlElement | null, input: ComplianceCheckInput): ComplianceFinding {
  if (!root) return finding('qr', false, 'No document to check.');
  let tags: ReturnType<typeof decodeQrPayload>;
  try {
    tags = decodeQrPayload(input.qr);
  } catch (error) {
    return finding('qr', false, `The QR payload is not decodable: ${messageOf(error)}`);
  }
  const byTag = new Map(tags.map((tag) => [tag.tag, tag.value]));
  const problems: string[] = [];

  for (const tag of [1, 2, 3, 4, 5]) {
    if (!byTag.has(tag)) problems.push(`Tag ${tag} is missing.`);
  }
  if (problems.length > 0) return finding('qr', false, problems.join(' '));

  const sellerName = byTag.get(1) ?? '';
  const sellerVat = byTag.get(2) ?? '';
  const timestamp = byTag.get(3) ?? '';
  const total = byTag.get(4) ?? '';
  const vat = byTag.get(5) ?? '';

  if (sellerName !== input.seller.name) problems.push('Tag 1 is not the seller name on the invoice.');
  if (sellerVat !== input.seller.vatNumber) problems.push('Tag 2 is not the seller VAT number on the invoice.');

  const issueDate = childText(root, 'cbc:IssueDate') ?? '';
  const issueTime = childText(root, 'cbc:IssueTime') ?? '';
  if (!timestamp.startsWith(issueDate) || !timestamp.includes(issueTime)) {
    problems.push('Tag 3 is not the invoice timestamp.');
  }

  const totals = childOf(root, 'cac:LegalMonetaryTotal');
  const inclusive = childText(totals ?? root, 'cbc:TaxInclusiveAmount') ?? '';
  const taxTotal = childOf(root, 'cac:TaxTotal');
  const tax = taxTotal ? childText(taxTotal, 'cbc:TaxAmount') ?? '' : '';
  if (halalas(total) !== halalas(inclusive)) problems.push('Tag 4 is not the invoice total including VAT.');
  if (halalas(vat) !== halalas(tax)) problems.push('Tag 5 is not the invoice VAT amount.');

  if (problems.length > 0) return finding('qr', false, problems.join(' '));
  return finding('qr', true, 'All five mandatory tags are present and each matches the invoice it is printed on.');
}

function checkPihAndCounter(root: XmlElement | null, input: ComplianceCheckInput): ComplianceFinding {
  if (!root) return finding('pih-and-counter', false, 'No document to check.');
  const problems: string[] = [];

  const pih = previousHashOf(root) ?? '';
  if (pih !== input.previousInvoiceHash) {
    problems.push('The document carries a different previous invoice hash than the one it was built with.');
  }
  if (input.previousInvoiceHash !== input.expectedPreviousInvoiceHash) {
    problems.push('The previous invoice hash is not the hash of this branch’s last accepted invoice.');
  }

  const counter = counterValueOf(root) ?? 0;
  if (!Number.isFinite(counter) || counter <= 0) problems.push('The invoice counter value is not a positive integer.');
  if (counter !== input.invoiceCounterValue) {
    problems.push(`The document carries counter ${counter} but was issued counter ${input.invoiceCounterValue}.`);
  }
  if (counter !== input.expectedCounter) {
    problems.push(`The counter ${counter} is not the one this branch should be issuing (${input.expectedCounter}).`);
  }

  if (problems.length > 0) return finding('pih-and-counter', false, problems.join(' '));
  return finding(
    'pih-and-counter',
    true,
    'The document carries the previous hash this branch expects and the counter it was issued, and the counter only moves forward.',
  );
}

/** The ICV lives in an additional document reference, not in a plain field. */
export function counterValueOf(root: XmlElement): number | null {
  const reference = findAll(root, 'cac:AdditionalDocumentReference').find(
    (candidate) => textContent(childOf(candidate, 'cbc:ID')) === 'ICV',
  );
  const raw = reference ? textContent(childOf(reference, 'cbc:UUID')) : undefined;
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

/** The PIH lives in its own additional document reference, as an attachment. */
export function previousHashOf(root: XmlElement): string | null {
  const reference = findAll(root, 'cac:AdditionalDocumentReference').find(
    (candidate) => textContent(childOf(candidate, 'cbc:ID')) === 'PIH',
  );
  const attachment = reference ? childOf(reference, 'cac:Attachment') : undefined;
  const value = attachment ? textContent(childOf(attachment, 'cbc:EmbeddedDocumentBinaryObject')) : undefined;
  return value ?? null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The compliance invoice.
 *
 * Built by the same function a real sale goes through, from the same facts, so
 * the document ZATCA checks is the document this shop would submit. A hand-made
 * sample would prove the sample works, which is not the question.
 *
 * The line is deliberately boring: one unit at 100.00 SAR plus 15% VAT, cash,
 * issued in Riyadh time. What is being tested is the machinery around the
 * document — its UUID, its counter, the chain, the stamp and the QR — and a
 * complicated line would make a failure harder to attribute.
 */
export function complianceInvoiceInput(facts: {
  readonly invoiceNumber: string;
  readonly uuid: string;
  readonly issuedAt: string;
  readonly invoiceCounterValue: number;
  readonly previousInvoiceHash: string;
  readonly seller: ZatcaParty;
  readonly kind?: 'standard' | 'simplified';
  readonly documentType?: import('./types').DocumentType;
  readonly billingReference?: { readonly invoiceNumber: string; readonly uuid: string };
  readonly reason?: string;
}): import('./types').ZatcaInvoiceInput {
  const net = 10000;
  const vat = 1500;
  const kind = facts.kind ?? 'simplified';
  return {
    kind,
    // A standard invoice is cleared against a named VAT-registered buyer, so the
    // compliance pass needs one. ZATCA's sandbox accepts dummy values here, and
    // the buyer is labelled as a sample so nobody mistakes it for a real customer.
    buyer:
      kind === 'standard'
        ? {
            name: 'Compliance check buyer',
            vatNumber: '399999999999993',
            nationalAddress: {
              buildingNumber: '1234',
              streetName: 'King Fahd Road',
              district: 'Al Olaya',
              city: 'Riyadh',
              postalCode: '12211',
              additionalNumber: '5678',
              countryCode: 'SA',
            },
          }
        : undefined,
    invoiceNumber: facts.invoiceNumber,
    uuid: facts.uuid,
    issuedAt: facts.issuedAt,
    timeZone: 'Asia/Riyadh',
    invoiceCounterValue: facts.invoiceCounterValue,
    previousInvoiceHash: facts.previousInvoiceHash,
    currencyCode: 'SAR',
    seller: facts.seller,
    lines: [
      {
        id: '1',
        name: 'Compliance check sample',
        quantity: 1,
        unitPriceHalalas: net,
        lineExtensionHalalas: net,
        vatRate: 15,
        vatHalalas: vat,
        taxCategory: 'S',
      },
    ],
    totals: {
      taxExclusiveHalalas: net,
      taxHalalas: vat,
      taxInclusiveHalalas: net + vat,
      payableHalalas: net + vat,
    },
    paymentMeansCode: '10',
    documentType: facts.documentType ?? 'invoice',
    billingReference: facts.billingReference,
    reason: facts.reason,
    notes: facts.reason ? [facts.reason] : undefined,
  };
}
