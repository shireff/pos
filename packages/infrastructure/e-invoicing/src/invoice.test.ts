/**
 * The stamp: what it commits to, and what happens when the document changes.
 *
 * The two tests that matter most are `verifies a stored invoice` and `fails
 * verification once an amount is edited`. The first proves the signature is over
 * the bytes that were stored; the second proves the check is not vacuous.
 */
import { describe, expect, it } from 'vitest';
import {
  ZERO_PREVIOUS_INVOICE_HASH,
  buildSignedInvoice,
  decodeQrPayload,
  invoiceHashOf,
  parseXml,
  verifyInvoice,
  type ZatcaInvoiceInput,
} from '@packages/domain-e-invoicing';
import { NodeInvoiceCrypto, signingMaterialFrom } from './node-crypto';
import { TEST_CA_CERTIFICATE_BASE64, TEST_LEAF_CERTIFICATE_BASE64, TEST_LEAF_PRIVATE_KEY_PEM } from './test-fixtures';

const crypto = new NodeInvoiceCrypto();
const material = signingMaterialFrom(TEST_LEAF_PRIVATE_KEY_PEM, TEST_LEAF_CERTIFICATE_BASE64, [
  TEST_CA_CERTIFICATE_BASE64,
]);

const seller = {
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

function simplifiedSale(overrides: Partial<ZatcaInvoiceInput> = {}): ZatcaInvoiceInput {
  return {
    kind: 'simplified',
    invoiceNumber: 'INV-0001',
    uuid: '3f1a1b8c-9d2e-4f5a-8b7c-1d2e3f4a5b6c',
    issuedAt: '2026-12-12T10:00:00+03:00',
    timeZone: 'Asia/Riyadh',
    invoiceCounterValue: 1,
    previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
    currencyCode: 'SAR',
    seller,
    lines: [
      { id: '1', name: 'Arabic coffee 250g', quantity: 2, unitPriceHalalas: 2500, lineExtensionHalalas: 5000, vatRate: 15, vatHalalas: 750, taxCategory: 'S' },
      { id: '2', name: 'Cardamom 100g', quantity: 1, unitPriceHalalas: 1000, lineExtensionHalalas: 1000, vatRate: 15, vatHalalas: 150, taxCategory: 'S' },
    ],
    totals: { taxExclusiveHalalas: 6000, taxHalalas: 900, taxInclusiveHalalas: 6900, payableHalalas: 6900 },
    ...overrides,
  };
}

describe('buildSignedInvoice', () => {
  it('produces a document that verifies against its own signature', () => {
    const signed = buildSignedInvoice(simplifiedSale(), material, crypto);
    const verification = verifyInvoice(signed.xml, crypto);
    expect(verification.problems).toEqual([]);
    expect(verification.valid).toBe(true);
    expect(verification.invoiceHash).toBe(signed.invoiceHash);
    expect(verification.signedHash).toBe(signed.invoiceHash);
    expect(verification.qrMatches).toBe(true);
  });

  it('fails verification once an amount is edited', () => {
    const signed = buildSignedInvoice(simplifiedSale(), material, crypto);
    const edited = signed.xml.replace('<cbc:PayableAmount currencyID="SAR">69.00</cbc:PayableAmount>', '<cbc:PayableAmount currencyID="SAR">1.00</cbc:PayableAmount>');
    expect(edited).not.toBe(signed.xml);
    const verification = verifyInvoice(edited, crypto);
    expect(verification.valid).toBe(false);
    expect(verification.problems.join(' ')).toContain('has been edited');
  });

  it('fails verification when the QR is swapped for another invoice', () => {
    const first = buildSignedInvoice(simplifiedSale(), material, crypto);
    const second = buildSignedInvoice(simplifiedSale({ invoiceNumber: 'INV-0002', uuid: '11111111-2222-3333-4444-555555555555', invoiceCounterValue: 2 }), material, crypto);
    const swapped = first.xml.replace(first.qr, second.qr);
    const verification = verifyInvoice(swapped, crypto);
    expect(verification.valid).toBe(false);
    expect(verification.problems.join(' ')).toContain('QR carries a different invoice hash');
  });

  it('hashes exactly what it signs, so the stored XML re-hashes to the same value', () => {
    const signed = buildSignedInvoice(simplifiedSale(), material, crypto);
    expect(invoiceHashOf(signed.xml, crypto)).toBe(signed.invoiceHash);
    // The QR is outside the signed content, which is why replacing it during
    // clearance cannot break the stamp.
    expect(invoiceHashOf(signed.xml.replace(signed.qr, 'AAAA'), crypto)).toBe(signed.invoiceHash);
  });

  it('carries all nine QR tags on a simplified invoice', () => {
    const signed = buildSignedInvoice(simplifiedSale(), material, crypto);
    const tags = decodeQrPayload(signed.qr);
    expect(tags.map((tag) => tag.tag)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const byTag = new Map(tags.map((tag) => [tag.tag, tag.value]));
    expect(byTag.get(1)).toBe('Nady Market');
    expect(byTag.get(2)).toBe('310975123400003');
    expect(byTag.get(3)).toBe('2026-12-12T10:00:00Z');
    expect(byTag.get(4)).toBe('69.00');
    expect(byTag.get(5)).toBe('9.00');
    expect(byTag.get(6)).toBe(signed.invoiceHash);
    expect(crypto.verify(new TextEncoder().encode('wrong'), Buffer.from(byTag.get(7) ?? '', 'base64'), crypto.publicKeyPemFromCertificate(TEST_LEAF_CERTIFICATE_BASE64), 'p1363')).toBe(false);
  });

  it('leaves tag 9 off a standard invoice, which ZATCA stamps during clearance', () => {
    const signed = buildSignedInvoice(
      simplifiedSale({
        kind: 'standard',
        buyer: { name: 'Riyadh Trading Est.', vatNumber: '311111111100003' },
      }),
      material,
      crypto,
    );
    const tags = decodeQrPayload(signed.qr).map((tag) => tag.tag);
    expect(tags).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('writes the profile, type code and hash chain the specification asks for', () => {
    const signed = buildSignedInvoice(simplifiedSale({ invoiceCounterValue: 7, previousInvoiceHash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }), material, crypto);
    const root = parseXml(signed.xml);
    const flat = signed.xml;
    expect(flat).toContain('<cbc:ProfileID>reporting:1.0</cbc:ProfileID>');
    expect(flat).toContain('<cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode>');
    expect(flat).toContain('<cbc:ID>ICV</cbc:ID><cbc:UUID>7</cbc:UUID>');
    expect(flat).toContain('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
    expect(root.name).toBe('Invoice');
  });

  it('refuses a sale whose totals do not add up instead of sending it', () => {
    expect(() =>
      buildSignedInvoice(simplifiedSale({ totals: { taxExclusiveHalalas: 6000, taxHalalas: 900, taxInclusiveHalalas: 7000, payableHalalas: 7000 } }), material, crypto),
    ).toThrow(/BR-CO-15/);
  });

  it('refuses a standard invoice with no buyer', () => {
    expect(() => buildSignedInvoice(simplifiedSale({ kind: 'standard' }), material, crypto)).toThrow(/buyer/);
  });

  it('stamps two invoices with different hashes as the chain advances', () => {
    const first = buildSignedInvoice(simplifiedSale(), material, crypto);
    const second = buildSignedInvoice(
      simplifiedSale({ invoiceNumber: 'INV-0002', uuid: '11111111-2222-3333-4444-555555555555', invoiceCounterValue: 2, previousInvoiceHash: first.invoiceHash }),
      material,
      crypto,
    );
    expect(second.invoiceHash).not.toBe(first.invoiceHash);
    expect(second.xml).toContain(first.invoiceHash);
  });
});
