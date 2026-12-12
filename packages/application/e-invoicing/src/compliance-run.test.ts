/**
 * The compliance call: what it refuses before it sends, and what it records when
 * it does.
 *
 * The three refusals are the point. A branch with no certificate, a document that
 * fails a local check, and a process that has not been allowed to reach the
 * outside world must each stop before the network, and each must say which of the
 * three it was. A test that only covered the happy path would let all three slip.
 */
import { describe, expect, it } from 'vitest';
import {
  RunComplianceInvoice,
  ZatcaError,
  type ComplianceEvidence,
  type StoredCertificate,
  type ZatcaDeps,
} from './index';
import {
  NodeInvoiceCrypto,
  signingMaterialFrom,
  vatNumberFromCertificate,
} from '@packages/infrastructure-e-invoicing';
/**
 * The same fixture chain the infrastructure tests use: a secp256k1 CA and a leaf
 * carrying the taxpayer's VAT number in its subject alternative name. Copied here
 * rather than imported across a package boundary, because these tests are about
 * this layer's refusals and should not depend on another package's test files.
 */
const TEST_LEAF_PRIVATE_KEY_PEM = `-----BEGIN PRIVATE KEY-----
MIGEAgEAMBAGByqGSM49AgEGBSuBBAAKBG0wawIBAQQgLQP3sKnoQsyIDOLezo9q
zzji87tNcB3FrBHvDJFNVs2hRANCAASeL8hmvLq4XtpuEtqcVNXBPZSb/Yaqq3VP
DoLRxOIo6xpPs9OzgLAt38+cEs2ZDeB5XqVVUyTfZFZUg3fBvLne
-----END PRIVATE KEY-----`;
const TEST_LEAF_CERTIFICATE_BASE64 = 'MIICQzCCAemgAwIBAgIUKpXniqvhWJmpBcVn9sS6e/XFAHowCgYIKoZIzj0EAwIwPTELMAkGA1UEBhMCU0ExFjAUBgNVBAoMDVpBVENBIFRlc3QgQ0ExFjAUBgNVBAMMDVpBVENBIFRlc3QgQ0EwHhcNMjYxMjEyMTExMjUxWhcNMjcxMjEyMTExMjUxWjBdMQswCQYDVQQGEwJTQTEUMBIGA1UECgwLTmFkeSBNYXJrZXQxFzAVBgNVBAsMDklic2hhd3kgQnJhbmNoMR8wHQYDVQQDDBYxLVNtYXJ0UmV0YWlsLTEuMC0wMDAxMFYwEAYHKoZIzj0CAQYFK4EEAAoDQgAEni/IZry6uF7abhLanFTVwT2Um/2Gqqt1Tw6C0cTiKOsaT7PTs4CwLd/PnBLNmQ3geV6lVVMk32RWVIN3wby53qOBqTCBpjBkBgNVHREEXTBbpFkwVzEfMB0GCgmSJomT8ixkAQEMDzMxMDk3NTEyMzQwMDAwMzENMAsGA1UEDAwEMTAwMDEUMBIGA1UEGgwLTmFkeSBNYXJrZXQxDzANBgNVBA8MBlJldGFpbDAdBgNVHQ4EFgQUqpPdQ3AW5OKxiw8lekR18vtpxmowHwYDVR0jBBgwFoAUMLbk9XqpxzfLd+jeVVpImGdKjqMwCgYIKoZIzj0EAwIDSAAwRQIhAIdAsRlEW8dw4lYceTwabLLZ8QXbVurMR+GRPxHNVmT3AiBztHEArB1TlrL43GkNUcZFx3+zw1gBTkMPPt5NpUlyWg==';
const TEST_CA_CERTIFICATE_BASE64 = 'MIIBzDCCAXKgAwIBAgIUDLveWYuZdboqz4R9tY5koSBVz94wCgYIKoZIzj0EAwIwPTELMAkGA1UEBhMCU0ExFjAUBgNVBAoMDVpBVENBIFRlc3QgQ0ExFjAUBgNVBAMMDVpBVENBIFRlc3QgQ0EwHhcNMjYxMjEyMTExMjQzWhcNMzYxMjA5MTExMjQzWjA9MQswCQYDVQQGEwJTQTEWMBQGA1UECgwNWkFUQ0EgVGVzdCBDQTEWMBQGA1UEAwwNWkFUQ0EgVGVzdCBDQTBWMBAGByqGSM49AgEGBSuBBAAKA0IABGkCy0fDMDoGNJ/1EHhZAy6l+MokXzUCBZY7nAyML5LJV5jW0iFDHBBFpyYhYabo2jbqrWk9/u9KYb9VNUWGe8ejUzBRMB0GA1UdDgQWBBQwtuT1eqnHN8t36N5VWkiYZ0qOozAfBgNVHSMEGDAWgBQwtuT1eqnHN8t36N5VWkiYZ0qOozAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUCIQCUPnocmEUjN5oFzHsuPR9UOnPufqdP07hP6nVSjVl+wgIgMqjDy0+3jLKPi3FLszOPMud/FQinKtpwZgLOhk8dS1s=';

const crypto = new NodeInvoiceCrypto();
const material = signingMaterialFrom(TEST_LEAF_PRIVATE_KEY_PEM, TEST_LEAF_CERTIFICATE_BASE64, [
  TEST_CA_CERTIFICATE_BASE64,
]);

const certificate: StoredCertificate = {
  branchId: 'branch-1',
  kind: 'compliance',
  binarySecurityToken: TEST_LEAF_CERTIFICATE_BASE64,
  secret: 'secret-value',
  requestId: 'req-1',
  certificateDerBase64: TEST_LEAF_CERTIFICATE_BASE64,
  chainDerBase64: [TEST_CA_CERTIFICATE_BASE64],
  issuedAt: '2026-12-12T09:00:00.000Z',
  expiresAt: null,
};

const settings = {
  companyId: 'company-1',
  branchId: 'branch-1',
  enabled: true,
  environment: 'simulation' as const,
  invoiceKind: 'simplified' as const,
  invoiceTypeFlags: '1100',
  egsSerial: '1-SmartRetail-1.0-0001',
  seller: {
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
  },
  branchName: 'Ibshawy Branch',
  solutionName: 'SmartRetail',
  modelVersion: '1.0',
  onboarding: 'compliance-issued' as const,
  lastInvoiceCounter: 0,
};

function deps(overrides: Partial<ZatcaDeps> = {}): ZatcaDeps {
  const base: ZatcaDeps = {
    settings: {
      findByBranch: async () => settings,
      listByCompany: async () => [settings],
      save: async () => undefined,
    },
    certificates: {
      findByKind: async () => certificate,
      findActive: async () => certificate,
      save: async () => undefined,
    },
    invoices: {
      create: async () => undefined,
      findById: async () => null,
      findByOrder: async () => null,
      findUnsent: async () => [],
      list: async () => [],
      allocateCounter: async () => 1,
      lastAcceptedHash: async () => null,
      findDue: async () => [],
      updateSubmission: async () => undefined,
    },
    keys: {
      generate: async () => ({ privateKeyPem: TEST_LEAF_PRIVATE_KEY_PEM, publicKeyPem: '' }),
      read: async () => TEST_LEAF_PRIVATE_KEY_PEM,
      saveCsr: async () => undefined,
      readCsr: async () => null,
    },
    gateway: {
      requestComplianceCsid: async () => ({ requestId: 'r', binarySecurityToken: '', secret: '' }),
      requestProductionCsid: async () => ({ requestId: 'r', binarySecurityToken: '', secret: '' }),
      checkCompliance: async () => ({
        status: 200,
        validationResults: { errorMessages: [], warningMessages: [] },
        reportingStatus: { status: 'REPORTED' },
      }),
      submit: async () => ({ status: 200 }),
    },
    clock: { now: () => new Date('2026-12-12T10:15:00.000Z') },
    ids: { next: () => '8f0e1c1a-2b3d-4c5e-8f90-a1b2c3d4e5f6' },
    crypto,
    materials: { describe: () => material, vatNumberOf: (der) => vatNumberFromCertificate(der) },
    solution: { name: 'SmartRetail', modelVersion: '1.0' },
  };
  return { ...base, ...overrides };
}

class MemoryRecorder {
  public records: ComplianceEvidence[] = [];
  public async record(evidence: ComplianceEvidence): Promise<string> {
    this.records.push(evidence);
    return `/tmp/evidence-${this.records.length}.json`;
  }
}

async function failure(work: Promise<unknown>): Promise<ZatcaError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ZatcaError) return error;
    throw error;
  }
  throw new Error('expected a ZatcaError');
}

describe('RunComplianceInvoice', () => {
  it('refuses to send when the branch has no compliance certificate, and names where it comes from', async () => {
    const error = await failure(
      new RunComplianceInvoice(
        deps({ certificates: { ...deps().certificates, findByKind: async () => null } }),
        { outboundEnabled: true, baseUrl: null },
      ).execute({ companyId: 'company-1', branchId: 'branch-1' }),
    );
    expect(error.code).toBe('EINVOICING_COMPLIANCE_CSID_MISSING');
    expect(error.message).toContain('Fatoora portal');
    expect(error.message).toContain('OTP');
    expect(error.message).toContain('Nothing was sent');
  });

  it('refuses to send when outbound calls are switched off, and says nothing left the machine', async () => {
    let called = false;
    const gateway = {
      ...deps().gateway,
      checkCompliance: async () => {
        called = true;
        return { status: 200 };
      },
    };
    const error = await failure(
      new RunComplianceInvoice(deps({ gateway }), { outboundEnabled: false, baseUrl: null }).execute({
        companyId: 'company-1',
        branchId: 'branch-1',
      }),
    );
    expect(error.code).toBe('EINVOICING_OUTBOUND_DISABLED');
    expect(error.message).toContain('ZATCA_OUTBOUND_ENABLED');
    expect(called).toBe(false);
  });

  it('refuses to send a document that fails a local check', async () => {
    let called = false;
    const gateway = {
      ...deps().gateway,
      checkCompliance: async () => {
        called = true;
        return { status: 200 };
      },
    };
    // A seller VAT number that is not the one the certificate is bound to makes
    // the stamp check fail, which is exactly the case ZATCA rejects.
    const error = await failure(
      new RunComplianceInvoice(
        deps({
          gateway,
          settings: { ...deps().settings, findByBranch: async () => ({ ...settings, seller: { ...settings.seller, vatNumber: '311111111111113' } }) },
        }),
        { outboundEnabled: true, baseUrl: null },
      ).execute({ companyId: 'company-1', branchId: 'branch-1' }),
    );
    expect(error.code).toBe('EINVOICING_COMPLIANCE_PRECHECK_FAILED');
    expect(error.message).toContain('cryptographic-stamp');
    expect(called).toBe(false);
  });

  it('sends when allowed, records both sides verbatim, and keeps the secret out of the record', async () => {
    const recorder = new MemoryRecorder();
    let sentPayload: unknown = null;
    const gateway = {
      ...deps().gateway,
      checkCompliance: async (payload: unknown) => {
        sentPayload = payload;
        return {
          status: 200,
          validationResults: {
            errorMessages: [],
            warningMessages: [{ code: 'BR-KSA-W-1', message: 'A warning ZATCA would return.' }],
          },
          reportingStatus: { status: 'REPORTED' },
        };
      },
    };
    const result = await new RunComplianceInvoice(deps({ gateway }), { outboundEnabled: true, baseUrl: 'https://example.test' }, recorder).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
    });

    expect(result.passed).toBe(true);
    // A unit declaring both invoice types owes six documents, not one.
    expect(result.required).toBe(6);
    expect(result.documents).toHaveLength(6);
    expect(result.documents.map((document) => document.label)).toEqual([
      'Standard tax invoice',
      'Standard credit note',
      'Standard debit note',
      'Simplified tax invoice',
      'Simplified credit note',
      'Simplified debit note',
    ]);
    expect(result.documents.every((document) => document.localChecks.passed)).toBe(true);
    expect(result.documents[0].status).toBe(200);
    expect(recorder.records).toHaveLength(6);
    const evidence = recorder.records[0];
    expect(evidence.request.uuid).toBe('8f0e1c1a-2b3d-4c5e-8f90-a1b2c3d4e5f6');
    expect(evidence.request.invoiceBase64.length).toBeGreaterThan(100);
    expect(evidence.response.status).toBe(200);
    expect(JSON.stringify(evidence)).not.toContain('secret-value');
    expect(sentPayload).toMatchObject({ uuid: '8f0e1c1a-2b3d-4c5e-8f90-a1b2c3d4e5f6' });
    expect(result.documents[0].evidencePath).toBe('/tmp/evidence-1.json');
  });

  it('reports a rejection from ZATCA as a result, with the reasons, rather than throwing', async () => {
    const gateway = {
      ...deps().gateway,
      checkCompliance: async () => ({
        status: 400,
        validationResults: { errorMessages: [{ code: 'XSD_VALIDATION_ERROR', message: 'Not schema valid.' }], warningMessages: [] },
      }),
    };
    const result = await new RunComplianceInvoice(deps({ gateway }), { outboundEnabled: true, baseUrl: null }).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
    });
    expect(result.passed).toBe(false);
    expect(result.documents[0].errors[0].code).toBe('XSD_VALIDATION_ERROR');
  });
});

describe('the CSR template is chosen by environment', () => {
  it('uses a different template for each of the three gateways', async () => {
    const { CSR_TEMPLATE_NAMES, environmentForTemplate } = await import('@packages/domain-e-invoicing');
    expect(CSR_TEMPLATE_NAMES.sandbox).toBe('TSTZATCA-Code-Signing');
    expect(CSR_TEMPLATE_NAMES.simulation).toBe('PREZATCA-Code-Signing');
    expect(CSR_TEMPLATE_NAMES.production).toBe('ZATCA-Code-Signing');
    expect(new Set(Object.values(CSR_TEMPLATE_NAMES)).size).toBe(3);
    expect(environmentForTemplate('PREZATCA-Code-Signing')).toBe('simulation');
  });

  it('plans three documents for one declared type and six for both', async () => {
    const { complianceDocumentPlan } = await import('./compliance-run');
    expect(complianceDocumentPlan('1000').map((entry) => entry.label)).toEqual([
      'Standard tax invoice',
      'Standard credit note',
      'Standard debit note',
    ]);
    expect(complianceDocumentPlan('0100')).toHaveLength(3);
    expect(complianceDocumentPlan('1100')).toHaveLength(6);
  });
});

describe('a passing document needs ZATCA to say so', () => {
  it('does not treat a 200 with no disposition as a pass', async () => {
    const gateway = {
      ...deps().gateway,
      checkCompliance: async () => ({ status: 200, validationResults: { errorMessages: [], warningMessages: [] } }),
    };
    const result = await new RunComplianceInvoice(deps({ gateway }), { outboundEnabled: true, baseUrl: null }).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
    });
    expect(result.documents[0].disposition).toBeNull();
    expect(result.documents[0].passed).toBe(false);
    expect(result.passed).toBe(false);
  });
});
