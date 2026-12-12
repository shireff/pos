import { License, LicenseError } from '@packages/domain-billing';
import type { LicenseAuditTrail, LicenseClock, LicenseRepository } from '../ports';
import { systemLicenseClock } from '../ports';

export interface ApproveLicenseInput {
  licenseId: string;
  approvedBy: string;
  licenseName?: string;
  validFrom?: string;
  validTo?: string;
  pointsOfSaleLimit?: number;
  allowMultiplePos?: boolean;
  notes?: string | null;
}

/**
 * The master panel's approve action: the only way a pending request becomes a
 * license that unlocks anything. The name approved here is the tenant's display
 * name from then on.
 */
export class ApproveLicense {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly clock: LicenseClock = systemLicenseClock,
    private readonly audit?: LicenseAuditTrail,
  ) {}

  public async execute(input: ApproveLicenseInput): Promise<License> {
    const now = this.clock.now();
    const license = await this.licenses.findById(input.licenseId);
    if (!license) throw LicenseError.notFound(input.licenseId);

    const active = await this.licenses.findActiveByCompany(license.companyId);
    if (active && active.id !== license.id && active.isActiveAt(now)) {
      throw LicenseError.alreadyActive(license.companyId);
    }

    const expectedStatus = license.storedStatus;
    const before = { status: license.storedStatus, licenseName: license.licenseName };
    license.approve({
      approvedBy: input.approvedBy,
      at: now,
      licenseName: input.licenseName,
      validFrom: input.validFrom,
      validTo: input.validTo,
      pointsOfSaleLimit: input.pointsOfSaleLimit,
      allowMultiplePos: input.allowMultiplePos,
      notes: input.notes,
    });

    // Conditional write on the status we read: the second click of a double
    // click matches nothing and is refused instead of overwriting the first
    // approval.
    const saved = await this.licenses.saveIfStatus(license, expectedStatus);
    if (!saved) throw LicenseError.alreadyActive(license.companyId);

    await this.audit?.record({
      action: 'license_approved',
      licenseId: license.id,
      companyId: license.companyId,
      actorId: input.approvedBy,
      reason: 'license approved in the master panel',
      before,
      after: { status: license.storedStatus, licenseName: license.licenseName },
    });

    return license;
  }
}
