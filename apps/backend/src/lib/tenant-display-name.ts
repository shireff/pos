import { resolveTenantDisplayName } from '@packages/domain-billing';
import { MongoCompanyProfileReader, MongoLicenseRepository } from './license-repository';

const companies = new MongoCompanyProfileReader();
const licenses = new MongoLicenseRepository();

/**
 * The server-side source of a tenant's display name.
 *
 * Every server surface that prints the tenant — a receipt payload, a report
 * header, an export — calls this instead of reading `companies.name`, so a
 * surface added later inherits the rule: once the license is active, its name is
 * the tenant's name.
 */
export async function getTenantDisplayName(
  companyId: string,
  asOf: Date = new Date(),
): Promise<string> {
  const [company, license] = await Promise.all([
    companies.getCompany(companyId),
    licenses.findActiveByCompany(companyId),
  ]);

  return resolveTenantDisplayName({ companyName: company?.name ?? null, license }, asOf);
}
