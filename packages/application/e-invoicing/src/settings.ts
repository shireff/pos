/**
 * The platform switch and the branch's own configuration.
 *
 * Two rules carry the whole feature and both live here rather than in a route:
 * a tenant cannot enable the integration, and a change of VAT number invalidates
 * the certificate that was issued against the old one. The second is the one a
 * route would forget: the certificate carries the VAT number in its subject, so
 * keeping it after an edit would stamp invoices with a certificate that no
 * longer matches the seller printed on them.
 */
import {
  ZatcaError,
  type ZatcaDeps,
} from './ports';
import {
  assertValidVatNumber,
  type OnboardingStep,
  type ZatcaBranchSummary,
  type ZatcaEnvironment,
  type ZatcaSettings,
  type ZatcaParty,
} from '@packages/domain-e-invoicing';

/** Company data a tenant may edit. */
export interface BranchSettingsInput {
  readonly companyId: string;
  readonly branchId: string;
  readonly vatNumber: string;
  readonly companyName: string;
  readonly branchName: string;
  readonly nationalAddress: {
    readonly buildingNumber: string;
    readonly streetName: string;
    readonly district: string;
    readonly city: string;
    readonly postalCode: string;
    readonly additionalNumber?: string;
    readonly countryCode: string;
  };
}

const ENVIRONMENTS: readonly ZatcaEnvironment[] = ['sandbox', 'simulation', 'production'];

/**
 * What a shop's CSR declares unless its licence says otherwise: standard and
 * simplified. This product sells both, and a unit that declares one type and then
 * needs the other has to re-onboard.
 */
export const DEFAULT_INVOICE_TYPE_FLAGS = '1100';

/** Reads a branch's settings, or null when the platform never enabled it. */
export class GetBranchSettings {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string; branchId: string }): Promise<ZatcaSettings | null> {
    return this.deps.settings.findByBranch(input.companyId, input.branchId);
  }
}

/** Reads every branch of a company, for the master panel's list. */
export class ListBranchSettings {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string }): Promise<ZatcaSettings[]> {
    return this.deps.settings.listByCompany(input.companyId);
  }
}

/**
 * The master panel's switch, per branch.
 *
 * Disabling stops stamping and submission but keeps everything already issued:
 * an invoice that was sent stays sent, and the QR payload on a printed document
 * does not stop being valid because the integration was switched off later.
 */
export class EnableForBranch {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: {
    companyId: string;
    branchId: string;
    enabled: boolean;
    environment?: ZatcaEnvironment;
    actorId: string;
    branchName: string;
    seller: ZatcaParty;
  }): Promise<ZatcaSettings> {
    if (input.environment !== undefined && !ENVIRONMENTS.includes(input.environment)) {
      throw new ZatcaError('EINVOICING_INVALID_ENVIRONMENT', `Unknown environment "${input.environment}".`);
    }
    const existing = await this.deps.settings.findByBranch(input.companyId, input.branchId);
    const now = this.deps.clock.now().toISOString();
    const settings: ZatcaSettings = {
      companyId: input.companyId,
      branchId: input.branchId,
      enabled: input.enabled,
      environment: input.environment ?? existing?.environment ?? 'simulation',
      invoiceKind: existing?.invoiceKind ?? 'simplified',
      invoiceTypeFlags: existing?.invoiceTypeFlags ?? DEFAULT_INVOICE_TYPE_FLAGS,
      egsSerial: existing?.egsSerial ?? this.egsSerialFor(input.branchId),
      seller: input.seller,
      branchName: input.branchName,
      solutionName: existing?.solutionName ?? this.deps.solution.name,
      modelVersion: existing?.modelVersion ?? this.deps.solution.modelVersion,
      onboarding: existing?.onboarding ?? 'not-started',
      lastInvoiceCounter: existing?.lastInvoiceCounter ?? 0,
      enabledAt: input.enabled ? now : existing?.enabledAt,
      enabledBy: input.enabled ? input.actorId : existing?.enabledBy,
      updatedAt: now,
    };
    await this.deps.settings.save(settings);
    return settings;
  }

  /** `1-<solution>|2-<model>|3-<branch>`, ZATCA's EGS serial form. */
  private egsSerialFor(branchId: string): string {
    return `1-${this.deps.solution.name}|2-${this.deps.solution.modelVersion}|3-${branchId}`;
  }
}

/**
 * The tenant's own configuration.
 *
 * Refuses to touch `enabled`, `environment` or the onboarding step: those are the
 * platform's and the certificate's, and a tenant editing them would either
 * self-enable a paid integration or claim an onboarding it has not done.
 */
export class UpdateBranchSettings {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: BranchSettingsInput & { actorId: string }): Promise<ZatcaSettings> {
    const existing = await this.deps.settings.findByBranch(input.companyId, input.branchId);
    if (!existing) {
      throw new ZatcaError(
        'EINVOICING_NOT_ENABLED',
        'The ZATCA integration is not enabled for this branch.',
        403,
      );
    }
    assertValidVatNumber(input.vatNumber);
    if (!input.companyName.trim()) throw new ZatcaError('EINVOICING_INVALID_TERMS', 'The company name is required.');
    if (!input.branchName.trim()) throw new ZatcaError('EINVOICING_INVALID_TERMS', 'The branch name is required.');
    if (!input.nationalAddress.city.trim() || !input.nationalAddress.buildingNumber.trim()) {
      throw new ZatcaError('EINVOICING_INVALID_TERMS', 'The national address needs a city and a building number.');
    }

    const vatChanged = existing.seller.vatNumber !== input.vatNumber;
    // A certificate carries the VAT number in its subject, so a change means the
    // branch must onboard again. Keeping the old certificate would stamp
    // invoices with a certificate that names a different seller.
    const onboarding: OnboardingStep = vatChanged ? 'not-started' : existing.onboarding;

    const settings: ZatcaSettings = {
      ...existing,
      seller: {
        name: input.companyName,
        vatNumber: input.vatNumber,
        nationalAddress: input.nationalAddress,
      },
      branchName: input.branchName,
      onboarding,
      updatedAt: this.deps.clock.now().toISOString(),
    };
    await this.deps.settings.save(settings);
    return settings;
  }
}

/**
 * The master panel's per-branch view.
 *
 * Onboarding is per branch, so this is the list that answers "which of this
 * client's branches cannot submit yet", not a single flag for the tenant.
 */
export class ListBranchStatus {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string }): Promise<ZatcaBranchSummary[]> {
    const settings = await this.deps.settings.listByCompany(input.companyId);
    const summaries: ZatcaBranchSummary[] = [];
    for (const branch of settings) {
      const production = await this.deps.certificates.findByKind(branch.branchId, 'production');
      const invoices = await this.deps.invoices.list(input.companyId, { branchId: branch.branchId });
      summaries.push({
        branchId: branch.branchId,
        branchName: branch.branchName,
        enabled: branch.enabled,
        environment: branch.environment,
        onboarding: branch.onboarding,
        live: production !== null,
        lastInvoiceCounter: branch.lastInvoiceCounter,
        pendingInvoices: invoices.filter((invoice) => invoice.state === 'queued' || invoice.state === 'submitting').length,
        rejectedInvoices: invoices.filter((invoice) => invoice.state === 'rejected').length,
      });
    }
    return summaries;
  }
}
