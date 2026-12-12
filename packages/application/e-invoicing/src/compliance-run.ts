/**
 * Sending the compliance invoice, and refusing to send it.
 *
 * This is the one place in the integration that talks to ZATCA's compliance
 * endpoint on purpose. Everything about it is arranged so that the first real
 * call is evidence: the invoice is built by the sale path's own builder, the six
 * local checks run first and block the send if any of them fails, outbound calls
 * are switched off unless the configuration turns them on, and the request and
 * the response are recorded verbatim before anyone reports a result.
 *
 * The credential it needs is the one thing this code cannot manufacture: a
 * compliance certificate for the branch, which exists only after a human takes an
 * OTP from the Fatoora portal. When it is missing the error says exactly that and
 * names the step, because a vague failure here costs a support call.
 */
import {
  COMPLIANCE_CHECKS,
  ZERO_PREVIOUS_INVOICE_HASH,
  complianceInvoiceInput,
  runLocalComplianceChecks,
  type ComplianceReport,
} from '@packages/domain-e-invoicing';
import { buildSignedInvoice } from '@packages/domain-e-invoicing';
import { ZatcaError, type StoredCertificate, type ZatcaDeps } from './ports';

/** What this process is allowed to do to the outside world. Empty by default. */
export interface ZatcaRunConfig {
  /** False unless something deliberately switched it on. */
  readonly outboundEnabled: boolean;
  /** Set only for a runner that has been pointed at an environment on purpose. */
  readonly baseUrl: string | null;
}

export const DEFAULT_RUN_CONFIG: ZatcaRunConfig = { outboundEnabled: false, baseUrl: null };

/** The evidence of one compliance call, recorded before it is reported on. */
export interface ComplianceEvidence {
  readonly at: string;
  readonly companyId: string;
  readonly branchId: string;
  readonly environment: string;
  readonly endpoint: string;
  readonly localChecks: ComplianceReport;
  readonly request: {
    readonly invoiceHash: string;
    readonly uuid: string;
    readonly invoiceBase64: string;
    /** Only the kind: the token and the secret are never written down. */
    readonly credentials: 'compliance';
  };
  readonly response: {
    readonly status: number;
    readonly body: unknown;
  };
}

export interface ComplianceRecorder {
  /** Persists the evidence and returns where it was written. */
  record(evidence: ComplianceEvidence): Promise<string>;
}

export interface ComplianceRunResult {
  readonly passed: boolean;
  readonly status: number;
  readonly errors: readonly { readonly code: string; readonly message: string }[];
  readonly warnings: readonly { readonly code: string; readonly message: string }[];
  readonly localChecks: ComplianceReport;
  readonly evidencePath: string;
}

export class RunComplianceInvoice {
  public constructor(
    private readonly deps: ZatcaDeps,
    private readonly config: ZatcaRunConfig = DEFAULT_RUN_CONFIG,
    private readonly recorder?: ComplianceRecorder,
  ) {}

  public async execute(input: { companyId: string; branchId: string }): Promise<ComplianceRunResult> {
    const settings = await this.deps.settings.findByBranch(input.companyId, input.branchId);
    if (!settings || !settings.enabled) {
      throw new ZatcaError(
        'EINVOICING_NOT_ENABLED',
        'The ZATCA integration is not enabled for this branch, so there is nothing to submit.',
        403,
      );
    }

    const certificate = await this.deps.certificates.findByKind(input.branchId, 'compliance');
    if (!certificate) {
      throw new ZatcaError(
        'EINVOICING_COMPLIANCE_CSID_MISSING',
        [
          'This branch has no compliance certificate, which is the credential the compliance call needs.',
          'Get it in this order: generate the certificate request on this screen, then open the Fatoora portal,',
          'choose Onboard a new EGS unit for this VAT number, and copy the OTP it shows. Submitting that OTP',
          'here exchanges the request for the compliance certificate. Nothing was sent to ZATCA.',
        ].join(' '),
        409,
      );
    }

    const privateKeyPem = await this.deps.keys.read(input.branchId);
    if (!privateKeyPem) {
      throw new ZatcaError(
        'EINVOICING_KEY_MISSING',
        'This branch has no stamping key, so the invoice cannot be signed. Generate the certificate request again: it creates the key pair and keeps the private key on the server.',
        409,
      );
    }

    const counter = settings.lastInvoiceCounter + 1;
    const previousInvoiceHash =
      (await this.deps.invoices.lastAcceptedHash(input.branchId)) ?? ZERO_PREVIOUS_INVOICE_HASH;
    const now = this.deps.clock.now();

    const invoiceInput = complianceInvoiceInput({
      invoiceNumber: `COMPLIANCE-${now.getTime()}`,
      uuid: this.deps.ids.next(),
      issuedAt: now.toISOString(),
      invoiceCounterValue: counter,
      previousInvoiceHash,
      seller: settings.seller,
    });
    const signed = buildSignedInvoice(invoiceInput, this.deps.materials.describe(certificate, privateKeyPem), this.deps.crypto);

    const report = runLocalComplianceChecks({
      xml: signed.xml,
      invoiceHash: signed.invoiceHash,
      qr: signed.qr,
      seller: settings.seller,
      invoiceCounterValue: counter,
      expectedCounter: counter,
      previousInvoiceHash,
      expectedPreviousInvoiceHash: previousInvoiceHash,
      certificateVatNumber: this.deps.materials.vatNumberOf?.(certificate.certificateDerBase64) ?? null,
      crypto: this.deps.crypto,
    });

    if (!report.passed) {
      const failed = report.findings.filter((finding) => !finding.passed);
      const skipped = report.notChecked.map((entry) => entry.id);
      throw new ZatcaError(
        'EINVOICING_COMPLIANCE_PRECHECK_FAILED',
        [
          'The local compliance checks did not pass, so nothing was sent.',
          failed.length > 0 ? `Failed: ${failed.map((finding) => `${finding.id} (${finding.detail})`).join('; ')}.` : '',
          skipped.length > 0 ? `Not checked: ${skipped.join(', ')}.` : '',
        ]
          .filter(Boolean)
          .join(' '),
        422,
      );
    }

    if (!this.config.outboundEnabled) {
      throw new ZatcaError(
        'EINVOICING_OUTBOUND_DISABLED',
        [
          'Sending to ZATCA is switched off in this configuration (ZATCA_OUTBOUND_ENABLED is empty), so nothing left this machine.',
          'The invoice was built and passed all six local checks. Set ZATCA_OUTBOUND_ENABLED=true for the process that runs the',
          'compliance call to let it out.',
        ].join(' '),
        503,
      );
    }

    const response = await this.deps.gateway.checkCompliance(
      { invoiceHash: signed.invoiceHash, uuid: invoiceInput.uuid, invoice: Buffer.from(signed.xml, 'utf8').toString('base64') },
      { binarySecurityToken: certificate.binarySecurityToken, secret: certificate.secret },
      settings.environment,
    );

    const errors = response.validationResults?.errorMessages ?? [];
    const warnings = response.validationResults?.warningMessages ?? [];
    const evidence: ComplianceEvidence = {
      at: now.toISOString(),
      companyId: input.companyId,
      branchId: input.branchId,
      environment: settings.environment,
      endpoint: this.config.baseUrl ?? 'configured ZATCA base url',
      localChecks: report,
      request: {
        invoiceHash: signed.invoiceHash,
        uuid: invoiceInput.uuid,
        invoiceBase64: Buffer.from(signed.xml, 'utf8').toString('base64'),
        credentials: 'compliance',
      },
      response: { status: response.status, body: response },
    };
    const evidencePath = this.recorder ? await this.recorder.record(evidence) : '(no recorder configured)';

    return {
      passed: errors.length === 0,
      status: response.status,
      errors,
      warnings,
      localChecks: report,
      evidencePath,
    };
  }
}

/** The six checks, for a screen that wants to explain them before anything runs. */
export function complianceCheckSummary(): readonly {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly localCoverage: string;
}[] {
  return COMPLIANCE_CHECKS.map((check) => ({
    id: check.id,
    name: check.name,
    source: check.source,
    localCoverage: check.localCoverage,
  }));
}

/** Where a branch stands against the credential the compliance call needs. */
export function complianceReadiness(
  certificate: StoredCertificate | null,
  hasKey: boolean,
): { readonly ready: boolean; readonly missing: string | null } {
  if (!certificate) {
    return {
      ready: false,
      missing:
        'No compliance certificate for this branch. Generate the certificate request, take the OTP from the Fatoora portal, and submit it.',
    };
  }
  if (!hasKey) {
    return { ready: false, missing: 'No stamping key on the server for this branch. Generate the certificate request again.' };
  }
  return { ready: true, missing: null };
}
