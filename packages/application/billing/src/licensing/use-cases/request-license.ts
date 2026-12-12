import { License, LicenseError } from '@packages/domain-billing';
import type {
  CompanyProfileReader,
  LicenseAuditTrail,
  LicenseClock,
  LicenseRepository,
} from '../ports';
import { systemLicenseClock } from '../ports';

export interface RequestLicenseInput {
  companyId: string;
  requestedBy: string;
  notes?: string | null;
}

export interface RequestLicenseOutput {
  license: License;
  /** False when an identical pending request was already waiting. */
  created: boolean;
}

/**
 * A tenant asking for a license, from its own settings.
 *
 * Everything the platform owns — status, license number, the POS limits and the
 * approval fields — is set here from the company record and platform defaults.
 * The caller's input has nowhere to put them, so a tenant cannot approve itself.
 */
export class RequestLicense {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly companies: CompanyProfileReader,
    private readonly clock: LicenseClock = systemLicenseClock,
    private readonly audit?: LicenseAuditTrail,
  ) {}

  public async execute(input: RequestLicenseInput): Promise<RequestLicenseOutput> {
    const now = this.clock.now();
    const company = await this.companies.getCompany(input.companyId);
    if (!company) {
      throw new LicenseError(
        'LICENSE_COMPANY_SETTINGS_MISSING',
        `Company ${input.companyId} has no settings to build a license from.`,
        404,
        'license.error.companyMissing',
        { companyId: input.companyId },
      );
    }

    const active = await this.licenses.findActiveByCompany(input.companyId);
    if (active && active.isActiveAt(now)) throw LicenseError.alreadyActive(input.companyId);

    const pending = await this.licenses.findPendingByCompany(input.companyId);
    if (pending) return { license: pending, created: false };

    const license = License.requestPending({
      companyId: input.companyId,
      companyName: company.name,
      requestedBy: input.requestedBy,
      now,
      notes: input.notes ?? null,
    });

    await this.licenses.save(license);
    await this.audit?.record({
      action: 'license_requested',
      licenseId: license.id,
      companyId: license.companyId,
      actorId: input.requestedBy,
      reason: 'tenant requested a license',
      after: { status: license.storedStatus, licenseNumber: license.licenseNumber },
    });

    return { license, created: true };
  }
}
