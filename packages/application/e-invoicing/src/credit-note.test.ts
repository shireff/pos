/**
 * A return against an e-invoiced sale is a credit note.
 *
 * The tests that matter are the document itself (type code 381, and it names the
 * invoice it corrects) and the two cases that must not produce one: a sale that
 * was never e-invoiced, and a repeated request for the same return.
 */
import { describe, expect, it } from 'vitest';
import { RecordCreditNoteForReturn, type StoredInvoice, type ZatcaDeps } from './index';
import { NodeInvoiceCrypto, signingMaterialFrom } from '@packages/infrastructure-e-invoicing';
import { childOf, parseXml, textContent, findAll } from '@packages/domain-e-invoicing';

const crypto = new NodeInvoiceCrypto();
const privateKeyPem = `-----BEGIN PRIVATE KEY-----
MIGEAgEAMBAGByqGSM49AgEGBSuBBAAKBG0wawIBAQQgwh5sEDo5cvDK8TerwGCe
DmypetZREHqNikDqkLjKdbGhRANCAAR1bOoXXSiiWCQD0NlI6ymzTP2mSn7m47yE
MdVDVAMVR4UwAkxuZO2BdIuxwFmMWeREVy4zNxZpBvr/oe37DZW4
-----END PRIVATE KEY-----`;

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

const settings = {
  companyId: 'company-1',
  branchId: 'branch-1',
  enabled: true,
  environment: 'simulation' as const,
  invoiceKind: 'simplified' as const,
  invoiceTypeFlags: '1100',
  egsSerial: '1-SmartRetail-1.0-0001',
  seller,
  branchName: 'Ibshawy Branch',
  solutionName: 'SmartRetail',
  modelVersion: '1.0',
  onboarding: 'production-issued' as const,
  lastInvoiceCounter: 7,
};

const originalInvoice: StoredInvoice = {
  id: 'inv-1',
  companyId: 'company-1',
  branchId: 'branch-1',
  orderId: 'order-1',
  invoiceNumber: 'INV-0007',
  uuid: '8f0e1c1a-2b3d-4c5e-8f90-a1b2c3d4e5f6',
  kind: 'simplified',
  documentType: 'invoice',
  invoiceCounterValue: 7,
  previousInvoiceHash: 'X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=',
  issuedAt: '2026-12-12T09:00:00.000Z',
  xml: '<Invoice/>',
  invoiceHash: 'hash-of-the-original',
  qr: 'qr-of-the-original',
  state: 'sent',
  attempts: 1,
};

function deps(overrides: {
  findByOrder?: (orderId: string) => Promise<StoredInvoice | null>;
  created?: StoredInvoice[];
} = {}): ZatcaDeps {
  const created = overrides.created ?? [];
  return {
    settings: {
      findByBranch: async () => settings,
      listByCompany: async () => [settings],
      save: async () => undefined,
    },
    certificates: {
      findByKind: async () => null,
      findActive: async () => ({
        branchId: 'branch-1',
        kind: 'production',
        binarySecurityToken: '',
        secret: '',
        requestId: 'r',
        certificateDerBase64: '',
        chainDerBase64: [],
        issuedAt: '2026-12-01T00:00:00.000Z',
        expiresAt: null,
      }),
      save: async () => undefined,
    },
    invoices: {
      create: async (invoice: StoredInvoice) => {
        created.push(invoice);
      },
      findById: async () => null,
      findByOrder: overrides.findByOrder ?? (async (orderId) => (orderId === 'order-1' ? originalInvoice : null)),
      findUnsent: async () => [],
      list: async () => [],
      allocateCounter: async () => 8,
      lastAcceptedHash: async () => 'hash-of-the-original',
      findDue: async () => [],
      updateSubmission: async () => undefined,
    },
    keys: {
      generate: async () => ({ privateKeyPem, publicKeyPem: '' }),
      read: async () => privateKeyPem,
      saveCsr: async () => undefined,
      readCsr: async () => null,
    },
    gateway: {
      requestComplianceCsid: async () => ({ requestId: 'r', binarySecurityToken: '', secret: '' }),
      requestProductionCsid: async () => ({ requestId: 'r', binarySecurityToken: '', secret: '' }),
      checkCompliance: async () => ({ status: 200 }),
      submit: async () => ({ status: 200 }),
    },
    clock: { now: () => new Date('2026-12-12T12:00:00.000Z') },
    ids: { next: () => 'credit-note-uuid' },
    crypto,
    // A signing double: the signature path is exercised in the infrastructure
    // tests, and this test is about the document's content and its guards.
    materials: {
      describe: () => ({
        privateKeyPem,
        certificate: {
          derBase64: '',
          chainDerBase64: [],
          issuerDn: 'CN=ZATCA Test CA',
          serialHex: '01',
          signatureBase64: 'c2ln',
        },
      }),
      vatNumberOf: () => seller.vatNumber,
    },
    solution: { name: 'SmartRetail', modelVersion: '1.0' },
  } as unknown as ZatcaDeps;
}

const returnLines = [{ name: 'Milk 1L', sku: 'SKU-1', quantity: 2, refundHalalas: 2300, vatRate: 15 }];

describe('RecordCreditNoteForReturn', () => {
  it('records a credit note that names the invoice it corrects', async () => {
    const created: StoredInvoice[] = [];
    const outcome = await new RecordCreditNoteForReturn(deps({ created })).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      orderId: 'order-1',
      returnId: 'return-1',
      reason: 'Customer changed their mind',
      issuedAt: '2026-12-12T12:00:00.000Z',
      lines: returnLines,
    });

    expect(outcome.recorded).toBe(true);
    expect(created).toHaveLength(1);
    const note = created[0];
    expect(note.documentType).toBe('credit-note');
    expect(note.billingReference).toEqual({ invoiceNumber: 'INV-0007', uuid: originalInvoice.uuid });
    expect(note.invoiceCounterValue).toBe(8);
    expect(note.previousInvoiceHash).toBe('hash-of-the-original');

    const xml = parseXml(note.xml);
    expect(textContent(childOf(xml, 'cbc:InvoiceTypeCode'))).toBe('381');
    expect(findAll(xml, 'cac:BillingReference')).toHaveLength(1);
    expect(childOf(xml, 'cbc:Note')).toBeDefined();
  });

  it('splits the refund into net and VAT rather than taxing a rounded total', async () => {
    const created: StoredInvoice[] = [];
    await new RecordCreditNoteForReturn(deps({ created })).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      orderId: 'order-1',
      returnId: 'return-1',
      reason: 'Damaged',
      issuedAt: '2026-12-12T12:00:00.000Z',
      lines: returnLines,
    });
    const xml = parseXml(created[0].xml);
    const taxTotal = childOf(xml, 'cac:TaxTotal');
    // 23.00 back, of which 3.00 is VAT and 20.00 is net.
    expect(textContent(childOf(taxTotal!, 'cbc:TaxAmount'))).toBe('3.00');
    expect(textContent(childOf(childOf(xml, 'cac:LegalMonetaryTotal')!, 'cbc:TaxExclusiveAmount'))).toBe('20.00');
  });

  it('does not issue a credit note for a sale that was never e-invoiced', async () => {
    const created: StoredInvoice[] = [];
    const outcome = await new RecordCreditNoteForReturn(deps({ created, findByOrder: async () => null })).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      orderId: 'order-1',
      returnId: 'return-1',
      reason: 'Changed mind',
      issuedAt: '2026-12-12T12:00:00.000Z',
      lines: returnLines,
    });
    expect(outcome.recorded).toBe(false);
    expect(created).toHaveLength(0);
  });

  it('issues one credit note per return, not one per request', async () => {
    const created: StoredInvoice[] = [];
    const existing = { ...originalInvoice, id: 'note-1', orderId: 'return-1', documentType: 'credit-note' as const };
    const outcome = await new RecordCreditNoteForReturn(
      deps({
        created,
        findByOrder: async (orderId) => (orderId === 'return-1' ? existing : originalInvoice),
      }),
    ).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      orderId: 'order-1',
      returnId: 'return-1',
      reason: 'Changed mind',
      issuedAt: '2026-12-12T12:00:00.000Z',
      lines: returnLines,
    });
    expect(outcome.recorded).toBe(true);
    expect(created).toHaveLength(0);
  });
});
