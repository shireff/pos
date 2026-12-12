import { ApiEndpoints, buildEndpoint } from '../../platform/endpoints';
import { client } from '../../platform/api-client';

/**
 * The shop's own side of ZATCA e-invoicing (docs/Zatca.md §3).
 *
 * Shared, like the screen that calls it: the desktop and the phone must talk to
 * the same endpoints with the same shapes, or the two products drift.
 *
 * Everything here is per branch, because the invoice counter chain is per branch.
 * The one thing this client cannot do is enable the integration: there is no
 * field for it in any request below, and the server refuses a branch the platform
 * has not enabled.
 */

/**
 * The three ZATCA gateways. `sandbox` is the developer portal (dummy OTP, canned
 * certificates), `simulation` is the Fatoora Simulation Portal (a real OTP from
 * the taxpayer's own account), `production` is live.
 */
export type ZatcaEnvironment = 'sandbox' | 'simulation' | 'production';

export type OnboardingStep =
  | 'not-started'
  | 'csr-generated'
  | 'compliance-issued'
  | 'compliance-checked'
  | 'production-issued';

export type SubmissionState = 'pending' | 'queued' | 'sent' | 'rejected';

export interface NationalAddress {
  buildingNumber: string;
  streetName: string;
  district: string;
  city: string;
  postalCode: string;
  additionalNumber?: string;
  countryCode: string;
}

export interface ZatcaParty {
  name: string;
  vatNumber: string;
  nationalAddress?: NationalAddress;
  registrationNumber?: string;
}

/** A branch's configuration as the server returns it, or null when not enabled. */
export interface BranchZatcaSettings {
  companyId: string;
  branchId: string;
  enabled: boolean;
  environment: ZatcaEnvironment;
  invoiceKind: 'standard' | 'simplified';
  /** What the CSR declares: 1000, 0100 or 1100. Decides how many compliance samples are owed. */
  invoiceTypeFlags: string;
  egsSerial: string;
  seller: ZatcaParty;
  branchName: string;
  solutionName: string;
  modelVersion: string;
  onboarding: OnboardingStep;
  lastInvoiceCounter: number;
  enabledAt?: string;
  enabledBy?: string;
  updatedAt?: string;
}

/** The company data a tenant may edit. Nothing about enabling it is in here. */
export interface BranchSettingsInput {
  branchId: string;
  vatNumber: string;
  companyName: string;
  branchName: string;
  nationalAddress: NationalAddress;
}

export interface InvoiceView {
  id: string;
  branchId: string;
  orderId: string;
  invoiceNumber: string;
  uuid: string;
  kind: 'standard' | 'simplified';
  invoiceCounterValue: number;
  issuedAt: string;
  state: SubmissionState;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  rejection: { code?: string; message: string } | null;
  qr: string;
}

export interface ComplianceCheckResult {
  passed: boolean;
  warnings: { code: string; message: string }[];
  errors: { code: string; message: string }[];
}

export interface CertificateSummary {
  kind: 'compliance' | 'production';
  requestId: string;
  issuedAt: string;
}

export interface SendUnsentResult {
  attempted: number;
  sent: number;
  rejected: number;
  stillQueued: number;
  alreadySent: boolean;
}

interface Envelope<T> {
  data: T;
}

async function getData<T>(url: string): Promise<T> {
  const response = await client.get<Envelope<T>>(url);
  return response.data.data;
}

async function send<T>(method: 'post' | 'put', url: string, payload: unknown): Promise<T> {
  const response = await client.request<Envelope<T>>({ method, url, data: payload });
  return response.data.data;
}

export const zatcaApi = {
  async settings(branchId: string): Promise<BranchZatcaSettings | null> {
    return getData<BranchZatcaSettings | null>(
      `${ApiEndpoints.EInvoicingSettings}?branchId=${encodeURIComponent(branchId)}`,
    );
  },

  async updateSettings(input: BranchSettingsInput): Promise<BranchZatcaSettings> {
    return send<BranchZatcaSettings>('put', ApiEndpoints.EInvoicingSettings, input);
  },

  /** Step one: the certificate signing request the portal's OTP is used against. */
  async generateCsr(branchId: string): Promise<{ csrBase64: string }> {
    return send<{ csrBase64: string }>(
      'post',
      buildEndpoint(ApiEndpoints.EInvoicingOnboardingStep, { step: 'csr' }),
      { branchId },
    );
  },

  async requestComplianceCsid(branchId: string, otp: string): Promise<CertificateSummary> {
    return send<CertificateSummary>(
      'post',
      buildEndpoint(ApiEndpoints.EInvoicingOnboardingStep, { step: 'compliance-csid' }),
      { branchId, otp },
    );
  },

  async runComplianceCheck(branchId: string): Promise<ComplianceCheckResult> {
    return send<ComplianceCheckResult>(
      'post',
      buildEndpoint(ApiEndpoints.EInvoicingOnboardingStep, { step: 'compliance-check' }),
      { branchId },
    );
  },

  async requestProductionCsid(branchId: string): Promise<CertificateSummary> {
    return send<CertificateSummary>(
      'post',
      buildEndpoint(ApiEndpoints.EInvoicingOnboardingStep, { step: 'production-csid' }),
      { branchId },
    );
  },

  async invoices(branchId: string, state?: SubmissionState): Promise<InvoiceView[]> {
    const query = new URLSearchParams({ branchId });
    if (state) query.set('state', state);
    return getData<InvoiceView[]>(`${ApiEndpoints.EInvoicingInvoices}?${query.toString()}`);
  },

  async submitInvoice(invoiceId: string): Promise<{ state: SubmissionState }> {
    return send<{ state: SubmissionState }>(
      'post',
      buildEndpoint(ApiEndpoints.EInvoicingInvoiceSubmit, { id: invoiceId }),
      {},
    );
  },

  async sendUnsent(branchId: string): Promise<SendUnsentResult> {
    return send<SendUnsentResult>('post', ApiEndpoints.EInvoicingSendUnsent, { branchId });
  },
};
