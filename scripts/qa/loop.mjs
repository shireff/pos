/**
 * One turn of the QA loop: zero everything, bring the installation back up, then
 * work one business type by hand.
 *
 * The owner's rule is that a fix which only works on top of leftover data is not
 * a fix, so every turn starts from an empty database rather than from the state
 * the last turn left. Usage: node scripts/qa/loop.mjs grocery [more types...]
 */
import { MongoClient } from 'mongodb';
import { execFileSync } from 'node:child_process';

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
const DB = process.env.MONGODB_DB_NAME ?? 'smart_retail_os';

async function zero() {
  const client = new MongoClient(URI);
  await client.connect();
  await client.db(DB).dropDatabase();
  await client.close();
  console.log(`zeroed ${DB}`);
}

function vitest(file) {
  execFileSync('npx', ['vitest', 'run', '--config', 'vitest.qa.config.ts', file], {
    stdio: 'inherit',
    env: process.env,
  });
}

const types = process.argv.slice(2);
if (types.length === 0) {
  console.error('usage: node scripts/qa/loop.mjs <businessType> [...]');
  process.exit(2);
}

await zero();
vitest('scripts/qa/db-bootstrap.test.ts');
vitest('scripts/qa/provision-tenants.test.ts');
for (const type of types) {
  execFileSync('node', ['scripts/qa/drive.mjs', type], { stdio: 'inherit', env: process.env });
}
