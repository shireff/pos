import { License, LicenseError, type LicenseTermsPatch } from '@packages/domain-billing';
import type { LicenseAuditTrail, LicenseClock, LicenseRepository } from '../ports';
import { systemLicenseClock } from '../ports';

export interface UpdateLicenseTermsInput {
  licenseId: string;
  by: string;
  patch: LicenseTermsPatch;
  reason?: string;
}

/** Changing the POS limits or the validity window after issue. */
export class UpdateLicenseTerms {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly clock: LicenseClock = systemLicenseClock,
    private readonly audit?: LicenseAuditTrail,
  ) {}

  public async execute(input: UpdateLicenseTermsInput): Promise<License> {
    const license = await this.licenses.findById(input.licenseId);
    if (!license) throw LicenseError.notFound(input.licenseId);

    const before = {
      pointsOfSaleLimit: license.pointsOfSaleLimit,
      allowMultiplePos: license.allowMultiplePos,
      validFrom: license.validFrom,
      validTo: license.validTo,
    };

    license.updateTerms(input.patch, this.clock.now());
    await this.licenses.save(license);
    await this.audit?.record({
      action: 'license_terms_updated',
      licenseId: license.id,
      companyId: license.companyId,
      actorId: input.by,
      reason: input.reason ?? 'license terms updated',
      before,
      after: {
        pointsOfSaleLimit: license.pointsOfSaleLimit,
        allowMultiplePos: license.allowMultiplePos,
        validFrom: license.validFrom,
        validTo: license.validTo,
      },
    });
    return license;
  }
}
