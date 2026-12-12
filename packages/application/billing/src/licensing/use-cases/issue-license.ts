import { License, LicenseError } from '@packages/domain-billing';
import type { LicenseAuditTrail, LicenseClock, LicenseRepository } from '../ports';
import { systemLicenseClock } from '../ports';

export interface IssueLicenseInput {
  companyId: string;
  licenseName: string;
  issuedBy: string;
  validFrom?: string;
  validTo?: string;
  pointsOfSaleLimit?: number;
  allowMultiplePos?: boolean;
  notes?: string | null;
  licenseNumber?: string;
}

/**
 * The platform issuing a license directly: no request, no approval step, active
 * from the moment it is created. This is the "he creates it directly" path.
 */
export class IssueLicense {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly clock: LicenseClock = systemLicenseClock,
    private readonly audit?: LicenseAuditTrail,
  ) {}

  public async execute(input: IssueLicenseInput): Promise<License> {
    const now = this.clock.now();

    const active = await this.licenses.findActiveByCompany(input.companyId);
    if (active && active.isActiveAt(now)) throw LicenseError.alreadyActive(input.companyId);

    if (input.licenseNumber) {
      const clash = await this.licenses.findByNumber(input.licenseNumber);
      if (clash) {
        throw new LicenseError(
          'LICENSE_INVALID_TERMS',
          `License number ${input.licenseNumber} is already in use.`,
          409,
          'license.error.numberTaken',
          { licenseNumber: input.licenseNumber },
        );
      }
    }

    const license = License.issueActive({
      companyId: input.companyId,
      licenseName: input.licenseName,
      issuedBy: input.issuedBy,
      now,
      validFrom: input.validFrom ? new Date(input.validFrom) : undefined,
      validTo: input.validTo ? new Date(input.validTo) : undefined,
      pointsOfSaleLimit: input.pointsOfSaleLimit,
      allowMultiplePos: input.allowMultiplePos,
      notes: input.notes ?? null,
      licenseNumber: input.licenseNumber,
    });

    await this.licenses.save(license);
    await this.audit?.record({
      action: 'license_issued',
      licenseId: license.id,
      companyId: license.companyId,
      actorId: input.issuedBy,
      reason: 'license issued directly by the platform',
      after: { status: license.storedStatus, licenseName: license.licenseName },
    });

    return license;
  }
}
