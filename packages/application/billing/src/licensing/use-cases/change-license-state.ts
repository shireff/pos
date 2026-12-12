import { License, LicenseError } from '@packages/domain-billing';
import type { LicenseAuditTrail, LicenseClock, LicenseRepository } from '../ports';
import { systemLicenseClock } from '../ports';

export interface ChangeLicenseStateInput {
  licenseId: string;
  by: string;
  reason: string;
}

class StateChanger {
  public constructor(
    protected readonly licenses: LicenseRepository,
    protected readonly clock: LicenseClock,
    protected readonly audit?: LicenseAuditTrail,
  ) {}

  protected async load(licenseId: string): Promise<License> {
    const license = await this.licenses.findById(licenseId);
    if (!license) throw LicenseError.notFound(licenseId);
    return license;
  }
}

/** Suspension: the license stays on record and stops unlocking anything. */
export class SuspendLicense extends StateChanger {
  public constructor(
    licenses: LicenseRepository,
    clock: LicenseClock = systemLicenseClock,
    audit?: LicenseAuditTrail,
  ) {
    super(licenses, clock, audit);
  }

  public async execute(input: ChangeLicenseStateInput): Promise<License> {
    const license = await this.load(input.licenseId);
    const before = { status: license.storedStatus };
    license.suspend({ by: input.by, at: this.clock.now(), reason: input.reason });
    await this.licenses.save(license);
    await this.audit?.record({
      action: 'license_suspended',
      licenseId: license.id,
      companyId: license.companyId,
      actorId: input.by,
      reason: input.reason,
      before,
      after: { status: license.storedStatus },
    });
    return license;
  }
}

/** Revocation: terminal. Nothing reopens a revoked license. */
export class RevokeLicense extends StateChanger {
  public constructor(
    licenses: LicenseRepository,
    clock: LicenseClock = systemLicenseClock,
    audit?: LicenseAuditTrail,
  ) {
    super(licenses, clock, audit);
  }

  public async execute(input: ChangeLicenseStateInput): Promise<License> {
    const license = await this.load(input.licenseId);
    const before = { status: license.storedStatus };
    license.revoke({ by: input.by, at: this.clock.now(), reason: input.reason });
    await this.licenses.save(license);
    await this.audit?.record({
      action: 'license_revoked',
      licenseId: license.id,
      companyId: license.companyId,
      actorId: input.by,
      reason: input.reason,
      before,
      after: { status: license.storedStatus },
    });
    return license;
  }
}
