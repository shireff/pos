import {
  ApproveLicense,
  GetCompanyLicense,
  IssueLicense,
  ListLicenses,
  PosRegistrationGuard,
  RequestLicense,
  RevokeLicense,
  SaleLicenseGuard,
  SellAccess,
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
  MongoTrialReader,
} from './license-repository';
import { signOfflineLicense } from './license-signing';
import { getMongoDb } from './cloud-db';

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
  /** The one answer to "may this company sell today", for the panel as well. */
  sellAccess: SellAccess;
}

/** Signs offline snapshots with the platform key. */
const platformSigner: OfflineLicenseSigner = {
  keyId: 'platform-license-key-1',
  sign: async (license: License, signedAt: Date): Promise<OfflineLicenseFile> =>
    // The licence carries the client's slug, read from the tenant's own record at
    // signing time: it is what the install sends to name its tenant afterwards.
    signOfflineLicense(license, signedAt, await tenantSlugFor(license.companyId)),
};

/** The tenant slug of the company a licence belongs to, or undefined when unknown. */
async function tenantSlugFor(companyId: string): Promise<string | undefined> {
  const db = await getMongoDb();
  const doc = await db
    .collection<Record<string, unknown> & { _id: string }>('companies')
    .findOne({ _id: companyId }, { projection: { slug: 1 } });
  const slug = doc?.slug;
  return typeof slug === 'string' && slug.length > 0 ? slug : undefined;
}

function buildDeps(): LicenseDeps {
  const licenses = new MongoLicenseRepository();
  const companies = new MongoCompanyProfileReader();
  const terminals = new MongoPosTerminalRegistry();
  const clock = systemLicenseClock;
  const trials = new MongoTrialReader();
  const sellAccess = new SellAccess(licenses, trials, clock);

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
    saleLicenseGuard: new SaleLicenseGuard(sellAccess, clock),
    sellAccess,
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
