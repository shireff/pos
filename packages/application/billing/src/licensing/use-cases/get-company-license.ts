import { LicenseError, type License, type OfflineLicenseFile } from '@packages/domain-billing';
import type {
  CompanyProfileReader,
  LicenseClock,
  LicenseRepository,
  OfflineLicenseSigner,
} from '../ports';
import { systemLicenseClock } from '../ports';

export interface GetCompanyLicenseInput {
  companyId: string;
}

export interface GetCompanyLicenseOutput {
  license: License | null;
  /** The signed file the device stores for offline use; null when not active. */
  offlineLicense: OfflineLicenseFile | null;
  /** The name every surface should show for this tenant. */
  displayName: string;
}

/**
 * What a tenant surface reads: its license, and — when the license is active —
 * the signed snapshot that lets it keep selling with no network.
 */
export class GetCompanyLicense {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly companies: CompanyProfileReader,
    private readonly signer: OfflineLicenseSigner,
    private readonly clock: LicenseClock = systemLicenseClock,
  ) {}

  public async execute(input: GetCompanyLicenseInput): Promise<GetCompanyLicenseOutput> {
    const now = this.clock.now();
    const [company, active, all] = await Promise.all([
      this.companies.getCompany(input.companyId),
      this.licenses.findActiveByCompany(input.companyId),
      this.licenses.findByCompany(input.companyId),
    ]);

    if (!company) {
      throw new LicenseError(
        'LICENSE_COMPANY_SETTINGS_MISSING',
        `Company ${input.companyId} was not found.`,
        404,
        'license.error.companyMissing',
        { companyId: input.companyId },
      );
    }

    const license = active ?? all[0] ?? null;
    const displayName =
      license && license.statusAt(now) === 'active' && license.licenseName?.trim()
        ? license.licenseName.trim()
        : company.name;

    const offlineLicense =
      license && license.statusAt(now) === 'active'
        ? await this.signer.sign(license, now)
        : null;

    return { license, offlineLicense, displayName };
  }
}
