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
  type DocumentType,
  type InvoiceKind,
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

/**
 * The invoice types this product declares on its CSRs: standard and simplified.
 *
 * It is one constant rather than a literal in two places, because the compliance
 * pass has to send exactly the types the CSR promised. A unit that declares both
 * and sends one gets no production certificate.
 */
export const DECLARED_INVOICE_TYPE_FLAGS = '1100';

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
    readonly label: string;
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

/** One document in the compliance pass. */
export interface ComplianceDocumentResult {
  readonly label: string;
  readonly kind: InvoiceKind;
  readonly documentType: DocumentType;
  readonly uuid: string;
  readonly invoiceCounterValue: number;
  readonly passed: boolean;
  /** ZATCA's own word for the outcome: REPORTED, CLEARED, or null when it said neither. */
  readonly disposition: string | null;
  readonly status: number;
  readonly errors: readonly { readonly code: string; readonly message: string }[];
  readonly warnings: readonly { readonly code: string; readonly message: string }[];
  readonly localChecks: ComplianceReport;
  readonly evidencePath: string;
}

export interface ComplianceRunResult {
  readonly passed: boolean;
  /** Every document the unit declared, in the order ZATCA expects them. */
  readonly documents: readonly ComplianceDocumentResult[];
  /** How many documents this unit owes ZATCA before a production CSID. */
  readonly required: number;
}

/**
 * Which documents a unit owes, from the invoice type flags on its CSR.
 *
 * Detailed Technical Guidelines v2, §3.3.4: a unit that declared the standard
 * type (`1000`) submits three standard documents, one that declared the
 * simplified type (`0100`) submits three simplified ones, and a unit that
 * declared both (`1100`) submits all six. Getting this wrong is not a soft
 * failure: ZATCA issues no production CSID until every declared type has been
 * exercised.
 */
export function complianceDocumentPlan(flags: string): { kind: InvoiceKind; documentType: DocumentType; label: string }[] {
  const standard = flags[0] === '1';
  const simplified = flags[1] === '1';
  const plan: { kind: InvoiceKind; documentType: DocumentType; label: string }[] = [];
  for (const kind of ['standard', 'simplified'] as const) {
    if (kind === 'standard' && !standard) continue;
    if (kind === 'simplified' && !simplified) continue;
    const name = kind === 'standard' ? 'Standard' : 'Simplified';
    plan.push({ kind, documentType: 'invoice', label: `${name} tax invoice` });
    plan.push({ kind, documentType: 'credit-note', label: `${name} credit note` });
    plan.push({ kind, documentType: 'debit-note', label: `${name} debit note` });
  }
  return plan;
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
          'To get it, in this order: on this screen press Generate the certificate request, and copy the request it shows.',
          'Then sign in to the Fatoora portal (fatoora.zatca.gov.sa) with the tax account, open E-invoicing, choose',
          'Onboard a new EGS unit, pick this branch and paste the request. The portal then shows a one-time code (OTP)',
          'that is valid for about an hour. Bring that code back to this screen and enter it in the OTP step: it',
          'exchanges the request for the compliance certificate. Nothing was sent to ZATCA.',
        ].join(' '),
        409,
      );
    }

    const privateKeyPem = await this.deps.keys.read(input.branchId);
    if (!privateKeyPem) {
      throw new ZatcaError(
        'EINVOICING_KEY_MISSING',
        'This branch has no stamping key, so the document cannot be signed. Generate the certificate request again: it creates the key pair and keeps the private key on the server.',
        409,
      );
    }

    // The pass has to cover exactly what this branch's CSR declared, not what the
    // product declares in general: a unit that promised one type and sends three
    // has not finished, and one that promised both and sends three is rejected.
    const plan = complianceDocumentPlan(settings.invoiceTypeFlags);
    const now = this.deps.clock.now();
    const material = this.deps.materials.describe(certificate, privateKeyPem);
    const certificateVatNumber = this.deps.materials.vatNumberOf?.(certificate.certificateDerBase64) ?? null;

    // The chain starts where this branch's real chain starts, and each document
    // in the pass points at the one before it, so the pass is a sequence rather
    // than six unrelated documents.
    let counter = settings.lastInvoiceCounter + 1;
    let previousInvoiceHash =
      (await this.deps.invoices.lastAcceptedHash(input.branchId)) ?? ZERO_PREVIOUS_INVOICE_HASH;

    // The notes reference the invoice from this same pass: a credit note with no
    // original is refused, and inventing a reference would test the wrong thing.
    const original = { invoiceNumber: `COMPLIANCE-${now.getTime()}`, uuid: this.deps.ids.next() };
    const results: ComplianceDocumentResult[] = [];

    for (const [index, entry] of plan.entries()) {
      const uuid = entry.documentType === 'invoice' ? original.uuid : this.deps.ids.next();
      const invoiceNumber =
        entry.documentType === 'invoice' ? original.invoiceNumber : `${original.invoiceNumber}-${entry.documentType === 'credit-note' ? 'CN' : 'DN'}-${index}`;

      const input_ = complianceInvoiceInput({
        invoiceNumber,
        uuid,
        issuedAt: now.toISOString(),
        invoiceCounterValue: counter,
        previousInvoiceHash,
        seller: settings.seller,
        kind: entry.kind,
        documentType: entry.documentType,
        billingReference: entry.documentType === 'invoice' ? undefined : original,
        reason: entry.documentType === 'invoice' ? undefined : 'Compliance check sample',
      });
      const signed = buildSignedInvoice(input_, material, this.deps.crypto);

      const report = runLocalComplianceChecks({
        xml: signed.xml,
        invoiceHash: signed.invoiceHash,
        qr: signed.qr,
        seller: settings.seller,
        invoiceCounterValue: counter,
        expectedCounter: counter,
        previousInvoiceHash,
        expectedPreviousInvoiceHash: previousInvoiceHash,
        certificateVatNumber,
        crypto: this.deps.crypto,
        documentType: entry.documentType,
      });

      if (!report.passed) {
        const failed = report.findings.filter((finding) => !finding.passed);
        const skipped = report.notChecked.map((skippedCheck) => skippedCheck.id);
        throw new ZatcaError(
          'EINVOICING_COMPLIANCE_PRECHECK_FAILED',
          [
            `The local compliance checks did not pass on the ${entry.label.toLowerCase()}, so nothing was sent.`,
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
            `The ${entry.label.toLowerCase()} was built and passed all six local checks. Set ZATCA_OUTBOUND_ENABLED=true for the`,
            'process that runs the compliance call to let it out.',
          ].join(' '),
          503,
        );
      }

      const payload = {
        invoiceHash: signed.invoiceHash,
        uuid,
        invoice: Buffer.from(signed.xml, 'utf8').toString('base64'),
      };
      const response = await this.deps.gateway.checkCompliance(
        payload,
        { binarySecurityToken: certificate.binarySecurityToken, secret: certificate.secret },
        settings.environment,
      );

      const errors = response.validationResults?.errorMessages ?? [];
      const warnings = response.validationResults?.warningMessages ?? [];
      const evidence: ComplianceEvidence = {
        at: this.deps.clock.now().toISOString(),
        companyId: input.companyId,
        branchId: input.branchId,
        environment: settings.environment,
        endpoint: this.config.baseUrl ?? 'configured ZATCA base url',
        localChecks: report,
        request: {
          invoiceHash: payload.invoiceHash,
          uuid: payload.uuid,
          invoiceBase64: payload.invoice,
          credentials: 'compliance',
          label: entry.label,
        },
        response: { status: response.status, body: response },
      };
      const evidencePath = this.recorder ? await this.recorder.record(evidence) : '(no recorder configured)';

      // ZATCA reports a passing document as REPORTED (simplified) or CLEARED
      // (standard). A 200 with errors is still a failure, and a 200 whose status
      // says neither is treated as not passed rather than assumed good.
      const disposition = response.reportingStatus?.status ?? response.clearanceStatus?.status ?? null;
      const accepted = disposition === 'REPORTED' || disposition === 'CLEARED';

      results.push({
        label: entry.label,
        kind: entry.kind,
        documentType: entry.documentType,
        uuid,
        invoiceCounterValue: counter,
        passed: errors.length === 0 && accepted,
        disposition,
        status: response.status,
        errors,
        warnings,
        localChecks: report,
        evidencePath,
      });

      counter += 1;
      previousInvoiceHash = signed.invoiceHash;
    }

    return {
      passed: results.every((document) => document.passed),
      documents: results,
      required: plan.length,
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
