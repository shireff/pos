/**
 * Creates one tenant per business type the code defines, through the product's own
 * provisioning use case (the same one the master console calls).
 */
import { MongoClient } from 'mongodb';
import { ProvisionTenant } from '@packages/application-identity';
import { MongoTenantProvisioning } from '../../apps/backend/src/lib/tenant-provisioning';
import { ScryptPasswordHasher } from '../../apps/backend/src/lib/password';

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
const DB = process.env.MONGODB_DB_NAME ?? 'smart_retail_os';

export const TYPES = [
  'grocery',
  'pharmacy',
  'mobile',
  'electronics',
  'clothing',
  'cosmetics',
  'gifts',
  'stationery',
  'hardware',
  'bakery',
  'bookstore',
  'restaurant',
  'wholesale',
  'butcher',
  'fuel',
  'laundry',
  'workshop',
] as const;

it('provisions one tenant per business type', async () => {
  const provisioner = new ProvisionTenant(new MongoTenantProvisioning(), new ScryptPasswordHasher());
  const client = new MongoClient(URI);
  await client.connect();
  const db = client.db(DB);
  const results: string[] = [];
  for (const type of TYPES) {
    const slug = `qa-${type}`;
    const existing = await db.collection('companies').findOne({ slug });
    if (existing) {
      results.push(`${type}: exists ${String(existing._id)}`);
      continue;
    }
    const result = await provisioner.execute({
      name: `QA ${type}`,
      slug,
      businessType: type,
      defaultCurrency: 'EGP',
      defaultLanguage: 'ar',
      timezone: 'Africa/Cairo',
      owner: {
        name: `Owner ${type}`,
        email: `owner@${type}.qa`,
        password: 'Owner@2026',
      },
    });
    if (result.isFail()) {
      results.push(`${type}: FAILED ${JSON.stringify(result.getError())}`);
      continue;
    }
    const out = result.getValue();
    results.push(`${type}: company=${out.tenant.companyId} branch=${out.branch.branchId} owner=${out.owner.userId}`);
  }
  await client.close();
  console.log(results.join('\n'));
});
