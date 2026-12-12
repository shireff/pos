/**
 * One wiring point for e-invoicing, in the shape `license-deps.ts` already uses.
 *
 * Route handlers ask for the deps instead of constructing repositories, which is
 * also what lets the route tests run without a database: they swap this object
 * for in-memory fakes with `setEInvoicingDepsForTests`.
 */
import {
  EnableForBranch,
  GenerateCsr,
  GetBranchSettings,
  ListBranchSettings,
  ListBranchStatus,
  ListInvoices,
  RecordCreditNoteForReturn,
  RecordInvoiceForSale,
  RequestComplianceCsid,
  RequestProductionCsid,
  RunComplianceCheck,
  RunComplianceInvoice,
  SendUnsent,
  SubmitInvoice,
  UpdateBranchSettings,
  type SigningKeyStore,
  type ZatcaCertificateRepository,
  type ZatcaClock,
  type ZatcaDeps,
  type ZatcaGateway,
  type ZatcaIds,
  type ZatcaInvoiceRepository,
  type ZatcaSettingsRepository,
} from '@packages/application-e-invoicing';
import type { ZatcaEnvironment } from '@packages/domain-e-invoicing';
import {
  MongoBranchKeyStore,
  MongoZatcaCertificateRepository,
  MongoZatcaInvoiceRepository,
  MongoZatcaSettingsRepository,
} from '@packages/infrastructure-mongodb';
import {
  NodeInvoiceCrypto,
  ZatcaClient,
  generateStampingKeyPair,
  signingMaterialFrom,
  vatNumberFromCertificate,
} from '@packages/infrastructure-e-invoicing';
import { Identifier } from '@packages/shared-kernel';
import { FileComplianceRecorder } from './e-invoicing-evidence';

export interface EInvoicingDeps {
  settings: ZatcaSettingsRepository;
  certificates: ZatcaCertificateRepository;
  invoices: ZatcaInvoiceRepository;
  keys: SigningKeyStore;
  getSettings: GetBranchSettings;
  listSettings: ListBranchSettings;
  updateSettings: UpdateBranchSettings;
  enableForBranch: EnableForBranch;
  listStatus: ListBranchStatus;
  generateCsr: GenerateCsr;
  requestComplianceCsid: RequestComplianceCsid;
  runComplianceCheck: RunComplianceCheck;
  requestProductionCsid: RequestProductionCsid;
  recordInvoice: RecordInvoiceForSale;
  /** A return against an e-invoiced sale becomes a credit note. */
  recordCreditNote: RecordCreditNoteForReturn;
  /** The compliance invoice, built and checked locally, then sent if allowed. */
  runComplianceInvoice: RunComplianceInvoice;
  submitInvoice: SubmitInvoice;
  sendUnsent: SendUnsent;
  listInvoices: ListInvoices;
}

/**
 * One client per Fatoora environment.
 *
 * A branch onboards against the sandbox and later moves to production; the two
 * are different hosts with different certificates, so the environment travels
 * with each call rather than being fixed when the client is built.
 */
const clients: Record<ZatcaEnvironment, ZatcaClient> = {
  // Three gateways, three hosts. The sandbox is the developer portal (dummy OTP,
  // canned certificates); simulation is the Fatoora Simulation portal, which is
  // the one that proves an integration with real facility data.
  sandbox: new ZatcaClient({ environment: 'sandbox' }),
  simulation: new ZatcaClient({ environment: 'simulation' }),
  production: new ZatcaClient({ environment: 'production' }),
};

const gateway: ZatcaGateway = {
  requestComplianceCsid: (csr, otp, environment) => clients[environment].requestComplianceCsid(csr, otp),
  requestProductionCsid: (requestId, credentials, environment) =>
    clients[environment].requestProductionCsid(requestId, credentials),
  checkCompliance: (payload, credentials, environment) => clients[environment].checkCompliance(payload, credentials),
  submit: (kind, payload, credentials, environment) =>
    kind === 'standard'
      ? clients[environment].clearStandard(payload, credentials)
      : clients[environment].reportSimplified(payload, credentials),
};

const clock: ZatcaClock = { now: () => new Date() };
const ids: ZatcaIds = { next: () => Identifier.generate() };

function buildDeps(): EInvoicingDeps {
  const settings = new MongoZatcaSettingsRepository();
  const certificates = new MongoZatcaCertificateRepository();
  const invoices = new MongoZatcaInvoiceRepository();
  const keys = new MongoBranchKeyStore(generateStampingKeyPair);

  // Off unless the environment says otherwise, so a developer machine or a test
  // run cannot post an invoice to ZATCA by opening the wrong screen.
  const outboundEnabled = process.env.ZATCA_OUTBOUND_ENABLED === 'true';

  const core: ZatcaDeps = {
    settings,
    certificates,
    invoices,
    keys,
    gateway,
    clock,
    ids,
    crypto: new NodeInvoiceCrypto(),
    // Reading a certificate's issuer, serial and CA signature needs the platform
    // crypto, so the application layer asks for the finished description.
    materials: {
      describe: (certificate, privateKeyPem) =>
        signingMaterialFrom(privateKeyPem, certificate.certificateDerBase64, certificate.chainDerBase64),
      vatNumberOf: (certificateDerBase64) => vatNumberFromCertificate(certificateDerBase64),
    },
    solution: { name: 'SmartRetail', modelVersion: '1.0' },
  };

  return {
    settings,
    certificates,
    invoices,
    keys,
    getSettings: new GetBranchSettings(core),
    listSettings: new ListBranchSettings(core),
    updateSettings: new UpdateBranchSettings(core),
    enableForBranch: new EnableForBranch(core),
    listStatus: new ListBranchStatus(core),
    generateCsr: new GenerateCsr(core),
    requestComplianceCsid: new RequestComplianceCsid(core),
    runComplianceCheck: new RunComplianceCheck(core),
    requestProductionCsid: new RequestProductionCsid(core),
    recordInvoice: new RecordInvoiceForSale(core),
    recordCreditNote: new RecordCreditNoteForReturn(core),
    runComplianceInvoice: new RunComplianceInvoice(
      core,
      { outboundEnabled, baseUrl: process.env.ZATCA_BASE_URL ?? null },
      new FileComplianceRecorder(),
    ),
    submitInvoice: new SubmitInvoice(core),
    sendUnsent: new SendUnsent(core),
    listInvoices: new ListInvoices(core),
  };
}

let cached: EInvoicingDeps | null = null;
let override: EInvoicingDeps | null = null;

export function getEInvoicingDeps(): EInvoicingDeps {
  if (override) return override;
  cached ??= buildDeps();
  return cached;
}

/** Test seam: pass null to fall back to the real wiring. */
export function setEInvoicingDepsForTests(deps: EInvoicingDeps | null): void {
  override = deps;
}
