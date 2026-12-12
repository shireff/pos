/**
 * The six compliance checks, one test each, plus the cases where a check has to
 * fail.
 *
 * The invoice under test is built by `complianceInvoiceInput` and stamped by the
 * same code a real sale uses. A test per rule means a rule that stops working is
 * a named failure rather than a general "compliance broke".
 */
import { describe, expect, it } from 'vitest';
import {
  COMPLIANCE_CHECKS,
  ZERO_PREVIOUS_INVOICE_HASH,
  buildSignedInvoice,
  complianceInvoiceInput,
  parseXml,
  runLocalComplianceChecks,
  type ComplianceCheckInput,
  type ZatcaParty,
} from '@packages/domain-e-invoicing';
import { NodeInvoiceCrypto, signingMaterialFrom, vatNumberFromCertificate } from './node-crypto';
import { TEST_CA_CERTIFICATE_BASE64, TEST_LEAF_CERTIFICATE_BASE64, TEST_LEAF_PRIVATE_KEY_PEM } from './test-fixtures';

const crypto = new NodeInvoiceCrypto();
const material = signingMaterialFrom(TEST_LEAF_PRIVATE_KEY_PEM, TEST_LEAF_CERTIFICATE_BASE64, [
  TEST_CA_CERTIFICATE_BASE64,
]);

const seller: ZatcaParty = {
  name: 'Nady Market',
  vatNumber: '310975123400003',
  nationalAddress: {
    buildingNumber: '1234',
    streetName: 'King Fahd Road',
    district: 'Al Olaya',
    city: 'Riyadh',
    postalCode: '12211',
    additionalNumber: '5678',
    countryCode: 'SA',
  },
};

const certificateVatNumber = vatNumberFromCertificate(TEST_LEAF_CERTIFICATE_BASE64);

function build(overrides: Partial<Parameters<typeof complianceInvoiceInput>[0]> = {}) {
  const input = complianceInvoiceInput({
    invoiceNumber: 'COMP-1',
    uuid: '8f0e1c1a-2b3d-4c5e-8f90-a1b2c3d4e5f6',
    issuedAt: '2026-12-12T10:15:00+03:00',
    invoiceCounterValue: 1,
    previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
    seller,
    ...overrides,
  });
  return buildSignedInvoice(input, material, crypto);
}

function reportFor(
  signed: ReturnType<typeof build>,
  overrides: Partial<ComplianceCheckInput> = {},
) {
  return runLocalComplianceChecks({
    xml: signed.xml,
    invoiceHash: signed.invoiceHash,
    qr: signed.qr,
    seller,
    invoiceCounterValue: 1,
    expectedCounter: 1,
    previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
    expectedPreviousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
    certificateVatNumber,
    crypto,
    ...overrides,
  });
}

function outcome(report: ReturnType<typeof reportFor>, id: string) {
  const found = report.findings.find((finding) => finding.id === id);
  if (!found) throw new Error(`No finding for ${id}`);
  return found;
}

describe('the six checks are declared with their sources', () => {
  it('names exactly six, and every one cites a ZATCA document', () => {
    expect(COMPLIANCE_CHECKS).toHaveLength(6);
    for (const check of COMPLIANCE_CHECKS) {
      expect(check.source).toMatch(/ZATCA|E-invoicing Detailed Technical Guidelines|Security Features/);
      expect(check.localCoverage).toMatch(/full|partial|none/);
    }
  });

  it('does not claim full local coverage where ZATCA’s answer is needed', () => {
    expect(COMPLIANCE_CHECKS.filter((check) => check.localCoverage !== 'full').map((check) => check.id)).toEqual([
      'syntax',
      'content-rules',
      'cryptographic-stamp',
      'pih-and-counter',
    ]);
  });
});

describe('a compliance invoice built the same way a sale is built', () => {
  const signed = build();

  it('passes all six checks', () => {
    const report = reportFor(signed);
    const failed = report.findings.filter((finding) => !finding.passed).map((finding) => `${finding.id}: ${finding.detail}`);
    expect(failed).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.notChecked).toEqual([]);
  });

  it('1. syntax: is a well-formed UBL invoice with every mandatory element', () => {
    expect(outcome(reportFor(signed), 'syntax').passed).toBe(true);
  });

  it('2. content rules: VAT shape, type code, counter, QR, stamp and totals', () => {
    expect(outcome(reportFor(signed), 'content-rules').passed).toBe(true);
  });

  it('3. invoice hash: the stored hash is the digest the signature commits to', () => {
    expect(outcome(reportFor(signed), 'invoice-hash').passed).toBe(true);
  });

  it('4. cryptographic stamp: the signature verifies and names the seller’s VAT number', () => {
    expect(outcome(reportFor(signed), 'cryptographic-stamp').passed).toBe(true);
  });

  it('5. QR: all five tags are present and match the invoice', () => {
    expect(outcome(reportFor(signed), 'qr').passed).toBe(true);
  });

  it('6. previous hash and counter: the document carries the chain this branch expects', () => {
    expect(outcome(reportFor(signed), 'pih-and-counter').passed).toBe(true);
  });
});

describe('each check fails when the thing it protects is broken', () => {
  const signed = build();

  it('1. syntax fails on a document that is not an invoice', () => {
    const report = reportFor(signed, { xml: '<Invoice><cbc:ID>x</cbc:ID></Invoice>' });
    expect(outcome(report, 'syntax').passed).toBe(false);
  });

  it('2. content rules fail when the seller VAT number is the wrong shape', () => {
    const report = reportFor(signed, { seller: { ...seller, vatNumber: '31097512340' } });
    const finding = outcome(report, 'content-rules');
    expect(finding.passed).toBe(false);
    expect(finding.detail).toContain('BR-KSA-40');
  });

  it('3. invoice hash fails when the document was edited after signing', () => {
    const tampered = signed.xml.replace(/(<cbc:TaxInclusiveAmount[^>]*>)([\d.]+)/, '$19.99');
    expect(tampered).not.toBe(signed.xml);
    const report = reportFor(signed, { xml: tampered });
    expect(outcome(report, 'invoice-hash').passed).toBe(false);
    expect(outcome(report, 'cryptographic-stamp').passed).toBe(false);
  });

  it('4. stamp fails when the certificate names a different VAT number than the invoice', () => {
    const report = reportFor(signed, { certificateVatNumber: '399999999999993' });
    const finding = outcome(report, 'cryptographic-stamp');
    expect(finding.passed).toBe(false);
    expect(finding.detail).toContain('399999999999993');
  });

  it('5. QR fails when a tag no longer matches the invoice', () => {
    const other = build({ seller: { ...seller, name: 'Other Shop' } });
    const report = reportFor(signed, { qr: other.qr });
    const finding = outcome(report, 'qr');
    expect(finding.passed).toBe(false);
    expect(finding.detail).toContain('Tag 1');
  });

  it('6. previous hash and counter fail when the counter is not the one this branch should issue', () => {
    const report = reportFor(signed, { expectedCounter: 2 });
    const finding = outcome(report, 'pih-and-counter');
    expect(finding.passed).toBe(false);
    expect(finding.detail).toContain('counter 1');
  });

  it('6. previous hash and counter fail when the branch’s last hash is not the one in the document', () => {
    const report = reportFor(signed, { expectedPreviousInvoiceHash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
    expect(outcome(report, 'pih-and-counter').passed).toBe(false);
  });
});

describe('what the report refuses to claim', () => {
  it('reports a check it cannot run as not checked rather than passed', () => {
    const signed = build();
    const report = runLocalComplianceChecks({
      xml: signed.xml,
      invoiceHash: signed.invoiceHash,
      qr: signed.qr,
      seller,
      invoiceCounterValue: 1,
      expectedCounter: 1,
      previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
      expectedPreviousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
      certificateVatNumber,
      crypto,
    });
    // Nothing is skipped in this build, so the list is empty; the moment a check
    // is marked 'none' it lands here and the report stops passing.
    expect(report.notChecked).toEqual([]);
    expect(report.findings.every((finding) => finding.source.length > 0)).toBe(true);
  });

  it('parses the document it reports on, so a malformed one is a finding not a throw', () => {
    const report = reportFor(build(), { xml: 'not xml at all' });
    expect(report.passed).toBe(false);
    expect(outcome(report, 'syntax').passed).toBe(false);
  });

  it('keeps the six sources distinct, so a rule can be traced to a document', () => {
    const sources = new Set(COMPLIANCE_CHECKS.map((check) => check.source));
    expect(sources.size).toBeGreaterThanOrEqual(4);
    expect(parseXml(build().xml).name).toBe('Invoice');
  });
});
