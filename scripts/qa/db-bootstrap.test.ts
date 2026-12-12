/**
 * Brings a database up the way an install does: schema, then every baseline seed.
 *
 * This runs under vitest because the repo's own migration and seed CLIs run under
 * ts-node ESM, which cannot resolve the extensionless relative imports the
 * packages use.
 *
 * Each seed is run and its failure recorded rather than thrown, because the point
 * of the loop is a defect list: a seed that cannot write its rows on a freshly
 * migrated database is a defect the install would hit, and the loop reports it.
 */
import { MongoClient } from 'mongodb';
import { MigrationRunner } from '@packages/infrastructure-mongodb/src/migration-runner';
import { seedSubscriptionPlans } from '@packages/infrastructure-mongodb/src/seeds/subscription-plans.seed';
import { seedDemoLicense } from '@packages/infrastructure-mongodb/src/seeds/license.seed';
import { seed as seedPlatformAdmin } from '@packages/infrastructure-mongodb/src/seeds/platform-admin.seed';

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
const DB = process.env.MONGODB_DB_NAME ?? 'smart_retail_os';

it('migrates and seeds the baseline', async () => {
  const client = new MongoClient(URI);
  await client.connect();
  const db = client.db(DB);
  await new MigrationRunner(db).up();

  const seeds: Array<[string, (d: unknown) => Promise<unknown>]> = [
    ['subscription-plans', seedSubscriptionPlans],
    ['platform-admin', seedPlatformAdmin],
    ['license', seedDemoLicense],
  ];
  const failures: string[] = [];
  for (const [name, seed] of seeds) {
    try {
      await seed(db);
      console.log(`seed ok: ${name}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${name}: ${message}`);
      console.log(`SEED FAILED: ${name}: ${message}`);
    }
  }
  await client.close();
  if (failures.length > 0) {
    console.log(`\nSEED FAILURES (${failures.length}):\n${failures.join('\n')}`);
  }
});
