/**
 * What the e-invoicing use cases need from storage, the network and the clock.
 *
 * The application layer owns the decisions — who may enable the integration, in
 * what order onboarding runs, when an invoice is retried — and the infrastructure
 * layer owns MongoDB, Fatoora and the key store. That split is what lets the
 * queue's rules be tested without a database or a network.
 */
import type {
  CertificateKind,
  SubmissionState,
  ZatcaEnvironment,
  ZatcaSettings,
} from '@packages/domain-e-invoicing';

/** A certificate and the secret that authenticates with it. */
export interface StoredCertificate {
  readonly branchId: string;
  readonly kind: CertificateKind;
  readonly binarySecurityToken: string;
  /** Basic-auth password. Encrypted at rest by the repository. */
  readonly secret: string;
  readonly requestId: string;
  readonly certificateDerBase64: string;
  readonly chainDerBase64: readonly string[];
  readonly issuedAt: string;
  readonly expiresAt: string | null;
}

/** One invoice as it is stored, before and after submission. */
export interface StoredInvoice {
  readonly id: string;
  readonly companyId: string;
  readonly branchId: string;
  readonly orderId: string;
  readonly invoiceNumber: string;
  readonly uuid: string;
  readonly kind: 'standard' | 'simplified';
  /** Invoice, credit note or debit note. Absent on documents written before notes existed. */
  readonly documentType?: import('@packages/domain-e-invoicing').DocumentType;
  /** The document this one corrects, for a credit or debit note. */
  readonly billingReference?: { readonly invoiceNumber: string; readonly uuid: string };
  /** The buyer as it stood on the sale, so a credit note can name them again. */
  readonly buyer?: import('@packages/domain-e-invoicing').ZatcaBuyerParty;
  readonly invoiceCounterValue: number;
  readonly previousInvoiceHash: string;
  readonly issuedAt: string;
  /** The signed XML, exactly as it is submitted and as it is verified. */
  readonly xml: string;
  readonly invoiceHash: string;
  /** The Base64 TLV payload printed as the QR. */
  readonly qr: string;
  readonly state: SubmissionState;
  readonly attempts: number;
  readonly nextAttemptAt?: string;
  readonly lastAttemptAt?: string;
  readonly lastError?: string;
  readonly rejection?: readonly { readonly code: string; readonly message: string }[];
  /** ZATCA's own response, kept so a dispute can be answered. */
  readonly zatcaResponse?: unknown;
}

/** A patch to an invoice's submission state. */
export interface SubmissionPatch {
  readonly state: SubmissionState;
  readonly attempts: number;
  readonly lastAttemptAt?: string;
  readonly nextAttemptAt?: string;
  readonly lastError?: string;
  readonly rejection?: readonly { readonly code: string; readonly message: string }[];
  readonly zatcaResponse?: unknown;
}

export interface ZatcaSettingsRepository {
  findByBranch(companyId: string, branchId: string): Promise<ZatcaSettings | null>;
  listByCompany(companyId: string): Promise<ZatcaSettings[]>;
  save(settings: ZatcaSettings): Promise<void>;
}

export interface ZatcaCertificateRepository {
  /** The certificate to stamp with: production when held, else compliance. */
  findActive(branchId: string): Promise<StoredCertificate | null>;
  findByKind(branchId: string, kind: CertificateKind): Promise<StoredCertificate | null>;
  save(certificate: StoredCertificate): Promise<void>;
}

export interface ZatcaInvoiceRepository {
  create(invoice: StoredInvoice): Promise<void>;
  findById(id: string): Promise<StoredInvoice | null>;
  findByOrder(orderId: string): Promise<StoredInvoice | null>;
  /** Invoices whose next attempt is due, oldest counter first. */
  findDue(branchId: string, now: Date, limit: number): Promise<StoredInvoice[]>;
  /** Everything not yet accepted, for the send-unsent action. */
  findUnsent(branchId: string): Promise<StoredInvoice[]>;
  list(companyId: string, filter?: { branchId?: string; state?: SubmissionState }): Promise<StoredInvoice[]>;
  updateSubmission(id: string, patch: SubmissionPatch): Promise<void>;
  /**
   * Hands out the next invoice counter value for a branch.
   *
   * Must be atomic per branch. Values are allowed to skip: a till takes a number
   * and may never use it, and ZATCA tolerates gaps but not repeats.
   */
  allocateCounter(branchId: string): Promise<number>;
  /** Base64 hash of the branch's most recently accepted invoice, if any. */
  lastAcceptedHash(branchId: string): Promise<string | null>;
}

/**
 * The Fatoora operations the use cases drive.
 *
 * Every call names the environment: a branch onboards against the sandbox and
 * later moves to production, and the two are different hosts with different
 * certificates. Passing it per call keeps one client honest for both.
 */
export interface ZatcaGateway {
  requestComplianceCsid(
    csrBase64: string,
    otp: string,
    environment: ZatcaEnvironment,
  ): Promise<{
    readonly requestId: string;
    readonly binarySecurityToken: string;
    readonly secret: string;
  }>;
  requestProductionCsid(
    complianceRequestId: string,
    credentials: { readonly binarySecurityToken: string; readonly secret: string },
    environment: ZatcaEnvironment,
  ): Promise<{ readonly requestId: string; readonly binarySecurityToken: string; readonly secret: string }>;
  checkCompliance(
    payload: { readonly invoiceHash: string; readonly uuid: string; readonly invoice: string },
    credentials: { readonly binarySecurityToken: string; readonly secret: string },
    environment: ZatcaEnvironment,
  ): Promise<{
    readonly status: number;
    readonly validationResults?: {
      readonly status?: string;
      readonly errorMessages?: readonly { readonly code: string; readonly message: string }[];
      readonly warningMessages?: readonly { readonly code: string; readonly message: string }[];
    };
    /** ZATCA's disposition for the document: REPORTED or CLEARED when it passed. */
    readonly reportingStatus?: { readonly status?: string };
    readonly clearanceStatus?: { readonly status?: string };
  }>;
  /** Reports a simplified invoice or clears a standard one. */
  submit(
    kind: 'standard' | 'simplified',
    payload: { readonly invoiceHash: string; readonly uuid: string; readonly invoice: string },
    credentials: { readonly binarySecurityToken: string; readonly secret: string },
    environment: ZatcaEnvironment,
  ): Promise<{
    readonly status: number;
    readonly validationResults?: {
      readonly status?: string;
      readonly errorMessages?: readonly { readonly code: string; readonly message: string }[];
      readonly warningMessages?: readonly { readonly code: string; readonly message: string }[];
    };
    readonly clearedInvoice?: string;
    readonly clearanceStatus?: { readonly status?: string };
    readonly reportingStatus?: { readonly status?: string };
  }>;
}

/** The branch's stamping key and the CSR built from it. */
export interface SigningKeyStore {
  /** Creates a key pair for the branch and returns the private half. */
  generate(branchId: string): Promise<{ readonly privateKeyPem: string; readonly publicKeyPem: string }>;
  read(branchId: string): Promise<string | null>;
  /** Keeps the generated CSR so a half-onboarded branch can resume with it. */
  saveCsr(branchId: string, csrBase64: string): Promise<void>;
  readCsr(branchId: string): Promise<string | null>;
}

/**
 * Turns a stored certificate into the material an invoice is stamped with.
 *
 * Reading a certificate's issuer, serial and CA signature needs the platform's
 * crypto, so the application layer asks for the finished description rather than
 * parsing DER itself.
 */
export interface SigningMaterialFactory {
  describe(certificate: StoredCertificate, privateKeyPem: string): import('@packages/domain-e-invoicing').SigningMaterial;
  /**
   * The VAT number the certificate is bound to, from its subject alternative
   * name, or null when it carries none.
   *
   * Optional so a test double need not implement it, but the compliance check
   * needs it: the stamp is only tied to the seller when the two numbers match.
   */
  vatNumberOf?(certificateDerBase64: string): string | null;
}

export interface ZatcaClock {
  now(): Date;
}

export interface ZatcaIds {
  next(): string;
}

/** Everything a use case is constructed with. */
export interface ZatcaDeps {
  readonly settings: ZatcaSettingsRepository;
  readonly certificates: ZatcaCertificateRepository;
  readonly invoices: ZatcaInvoiceRepository;
  readonly gateway: ZatcaGateway;
  readonly keys: SigningKeyStore;
  readonly materials: SigningMaterialFactory;
  readonly clock: ZatcaClock;
  readonly ids: ZatcaIds;
  readonly crypto: import('@packages/domain-e-invoicing').InvoiceCrypto;
  /** Default solution identity used to build the EGS serial. */
  readonly solution: { readonly name: string; readonly modelVersion: string };
}

/** The error codes the API maps to statuses (docs/Zatca.md §2). */
export class ZatcaError extends Error {
  public constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'ZatcaError';
  }
}

/** Environment a branch is configured for. */
export type { ZatcaEnvironment };
