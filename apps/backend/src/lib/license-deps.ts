import {
  ApproveLicense,
  GetCompanyLicense,
  IssueLicense,
  ListLicenses,
  PosRegistrationGuard,
  RequestLicense,
  RevokeLicense,
  SaleLicenseGuard,
  SuspendLicense,
  UpdateLicenseTerms,
  systemLicenseClock,
  type CompanyProfileReader,
  type LicenseAuditTrail,
  type LicenseClock,
  type LicenseRepository,
  type OfflineLicenseSigner,
  type PosTerminalRegistry,
} from '@packages/application-billing';
import type { License, OfflineLicenseFile } from '@packages/domain-billing';
import { licenseAuditTrail } from './license-audit';
import {
  MongoCompanyProfileReader,
  MongoLicenseRepository,
  MongoPosTerminalRegistry,
} from './license-repository';
import { signOfflineLicense } from './license-signing';

/**
 * One wiring point for licensing.
 *
 * Route handlers ask for the deps instead of constructing repositories, which is
 * also what lets the route tests run without a database: they swap this object
 * for in-memory fakes with `setLicenseDepsForTests`.
 */
export interface LicenseDeps {
  licenses: LicenseRepository;
  companies: CompanyProfileReader;
  terminals: PosTerminalRegistry;
  signer: OfflineLicenseSigner;
  audit: LicenseAuditTrail;
  clock: LicenseClock;
  requestLicense: RequestLicense;
  issueLicense: IssueLicense;
  approveLicense: ApproveLicense;
  suspendLicense: SuspendLicense;
  revokeLicense: RevokeLicense;
  updateLicenseTerms: UpdateLicenseTerms;
  listLicenses: ListLicenses;
  getCompanyLicense: GetCompanyLicense;
  posRegistrationGuard: PosRegistrationGuard;
  saleLicenseGuard: SaleLicenseGuard;
}

/** Signs offline snapshots with the platform key. */
const platformSigner: OfflineLicenseSigner = {
  keyId: 'platform-license-key-1',
  sign: async (license: License, signedAt: Date): Promise<OfflineLicenseFile> =>
    signOfflineLicense(license, signedAt),
};

function buildDeps(): LicenseDeps {
  const licenses = new MongoLicenseRepository();
  const companies = new MongoCompanyProfileReader();
  const terminals = new MongoPosTerminalRegistry();
  const clock = systemLicenseClock;

  return {
    licenses,
    companies,
    terminals,
    signer: platformSigner,
    audit: licenseAuditTrail,
    clock,
    requestLicense: new RequestLicense(licenses, companies, clock),
    issueLicense: new IssueLicense(licenses, clock, licenseAuditTrail),
    approveLicense: new ApproveLicense(licenses, clock, licenseAuditTrail),
    suspendLicense: new SuspendLicense(licenses, clock, licenseAuditTrail),
    revokeLicense: new RevokeLicense(licenses, clock, licenseAuditTrail),
    updateLicenseTerms: new UpdateLicenseTerms(licenses, clock, licenseAuditTrail),
    listLicenses: new ListLicenses(licenses),
    getCompanyLicense: new GetCompanyLicense(licenses, companies, platformSigner, clock),
    posRegistrationGuard: new PosRegistrationGuard(licenses, terminals, clock),
    saleLicenseGuard: new SaleLicenseGuard(licenses, clock),
  };
}

let cached: LicenseDeps | null = null;
let override: LicenseDeps | null = null;

export function getLicenseDeps(): LicenseDeps {
  if (override) return override;
  cached ??= buildDeps();
  return cached;
}

/** Test seam: pass null to fall back to the real wiring. */
export function setLicenseDepsForTests(deps: LicenseDeps | null): void {
  override = deps;
}
