/**
 * The Fatoora HTTP surface (docs/Zatca.md §3).
 *
 * Five endpoints, taken from ZATCA's own Fatoora Portal manual rather than
 * inferred from a third-party blog:
 *
 *   POST /compliance                  exchange a CSR and an OTP for a compliance CSID
 *   POST /compliance/invoices         run the compliance checks against sample invoices
 *   POST /production/csids            exchange the compliance CSID for a production CSID
 *   POST /invoices/reporting/single   report a simplified invoice (B2C), within 24h
 *   POST /invoices/clearance/single   clear a standard invoice (B2B) before it is issued
 *
 * Production lives under `/e-invoicing/core`, the sandbox under
 * `/e-invoicing/simulation`; both take `Accept-Version: V2`.
 *
 * Nothing here retries, queues or interprets a business rule: the client returns
 * what ZATCA said and the queue decides what that means. That split is what lets
 * the queue be tested without a network and the client be tested without a queue.
 */
import type { ZatcaEnvironment } from '@packages/domain-e-invoicing';

/** Where each environment answers. */
export const ZATCA_BASE_URLS: Readonly<Record<ZatcaEnvironment, string>> = {
  // The host ZATCA's Developer Portal Manual prints for the sandbox
  // (gw-api-gov.gazt.gov.sa) does not resolve; this is the one that answers. It
  // was found by probing, and the gateway's reply there is a business error
  // ("Invalid Request"), not a routing failure, which is how we know the path is
  // real. See docs/Zatca.md §12.
  sandbox: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal',
  simulation: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation',
  production: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core',
};

/** The API version every call declares. V2 is the only accepted version. */
export const ZATCA_API_VERSION = 'V2';

/** A validation message ZATCA returned. */
export interface ZatcaValidationMessage {
  readonly code: string;
  readonly message: string;
}

/** The validation block ZATCA returns on a compliance, reporting or clearance call. */
export interface ZatcaValidationResults {
  readonly status?: string;
  readonly errorMessages?: readonly ZatcaValidationMessage[];
  readonly warningMessages?: readonly ZatcaValidationMessage[];
  readonly infoMessages?: readonly ZatcaValidationMessage[];
}

/** A certificate and its secret, as onboarding returns them. */
export interface ZatcaCsid {
  readonly requestId: string;
  readonly dispositionMessage?: string;
  /** Base64 DER certificate; the Basic-auth username on later calls. */
  readonly binarySecurityToken: string;
  /** Basic-auth password. A secret: stored encrypted, never logged. */
  readonly secret: string;
  readonly errors?: readonly ZatcaValidationMessage[];
}

/** What a submission returned. */
export interface ZatcaSubmissionResponse {
  readonly status: number;
  readonly validationResults?: ZatcaValidationResults;
  /** Clearance returns the stamped invoice; reporting does not. */
  readonly clearedInvoice?: string;
  readonly clearanceStatus?: { readonly status?: string };
  readonly reportingStatus?: { readonly status?: string };
}

/** Credentials a call authenticates with. */
export interface ZatcaCredentials {
  readonly binarySecurityToken: string;
  readonly secret: string;
}

/** An invoice as the submission APIs take it. */
export interface ZatcaInvoicePayload {
  /** Base64 SHA-256 of the canonical invoice. */
  readonly invoiceHash: string;
  readonly uuid: string;
  /** Base64 of the signed XML. */
  readonly invoice: string;
}

export interface ZatcaClientOptions {
  readonly environment: ZatcaEnvironment;
  /** Overrides the base URL, for a test double or a proxy. */
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  /** Per-request timeout; Fatoora can be slow and must never hang a drain. */
  readonly timeoutMs?: number;
}

export class ZatcaHttpError extends Error {
  public constructor(
    message: string,
    public readonly status: number,
    public readonly body: string,
  ) {
    super(message);
    this.name = 'ZatcaHttpError';
  }
}

export class ZatcaClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  public constructor(options: ZatcaClientOptions) {
    this.baseUrl = options.baseUrl ?? ZATCA_BASE_URLS[options.environment];
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  /** Exchanges a CSR and the OTP from the Fatoora portal for a compliance CSID. */
  public async requestComplianceCsid(csrBase64: string, otp: string): Promise<ZatcaCsid> {
    return this.post<ZatcaCsid>('/compliance', { csr: csrBase64 }, { OTP: otp });
  }

  /** Exchanges the compliance CSID for the production CSID. */
  public async requestProductionCsid(complianceRequestId: string, credentials: ZatcaCredentials): Promise<ZatcaCsid> {
    return this.post<ZatcaCsid>('/production/csids', { compliance_request_id: complianceRequestId }, {}, credentials);
  }

  /** Runs the compliance checks against a sample invoice. */
  public async checkCompliance(payload: ZatcaInvoicePayload, credentials: ZatcaCredentials): Promise<ZatcaSubmissionResponse> {
    return this.post<ZatcaSubmissionResponse>('/compliance/invoices', { ...payload }, {}, credentials);
  }

  /** Reports a simplified invoice (B2C). ZATCA accepts it up to 24 hours later. */
  public async reportSimplified(payload: ZatcaInvoicePayload, credentials: ZatcaCredentials): Promise<ZatcaSubmissionResponse> {
    return this.post<ZatcaSubmissionResponse>('/invoices/reporting/single', { ...payload }, {}, credentials);
  }

  /** Clears a standard invoice (B2B) before it reaches the buyer. */
  public async clearStandard(payload: ZatcaInvoicePayload, credentials: ZatcaCredentials): Promise<ZatcaSubmissionResponse> {
    return this.post<ZatcaSubmissionResponse>('/invoices/clearance/single', { ...payload }, {}, credentials);
  }

  private async post<T>(
    path: string,
    body: unknown,
    extraHeaders: Record<string, string> = {},
    credentials?: ZatcaCredentials,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept-Version': ZATCA_API_VERSION,
        Accept: 'application/json',
        ...extraHeaders,
      };
      if (credentials) {
        const basic = Buffer.from(`${credentials.binarySecurityToken}:${credentials.secret}`).toString('base64');
        headers.Authorization = `Basic ${basic}`;
      }
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new ZatcaHttpError(`ZATCA ${path} returned HTTP ${response.status}`, response.status, text);
      }
      return (text ? JSON.parse(text) : {}) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
