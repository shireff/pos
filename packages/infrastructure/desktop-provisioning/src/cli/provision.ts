import * as fs from 'fs';
import { provisionLocalInstance } from '../provision';
import { resolveDataRoot } from '../paths';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const json = process.argv.includes('--json');
  const root = argument('root') ?? resolveDataRoot();
  // The installer passes these explicitly; it must not depend on the working
  // directory or on inherited environment variables.
  if (argument('migrations')) process.env.SMART_RETAIL_MIGRATIONS_DIR = argument('migrations');
  if (argument('schema')) process.env.SMART_RETAIL_SCHEMA_MANIFEST = argument('schema');
  const messageFile = argument('message-file');
  // Migration progress is printed to stdout, so a caller that needs the result as
  // JSON asks for a file instead of parsing a stream with logs in it.
  const jsonOut = argument('json-out');
  try {
    // The installer hands over the signed license it was given; without one the
    // installation still works but cannot sell until a license is installed.
    const licensePath = argument('license');
    const licensePublicKey = argument('license-public-key');
    const licenseKeyId = argument('license-key-id') ?? 'platform-license-key-1';

    const result = await provisionLocalInstance({
      root,
      mongodPath: argument('mongod'),
      port: argument('port') ? Number(argument('port')) : undefined,
      dbName: argument('db'),
      mode: process.argv.includes('--service') ? 'service' : 'process',
      dryRun: process.argv.includes('--dry-run'),
      log: json ? undefined : (line) => console.log(line),
      license:
        licensePath && licensePublicKey
          ? {
              path: licensePath,
              publicKey: licensePublicKey,
              keyId: licenseKeyId,
              companyId: argument('company'),
            }
          : undefined,
    });
    if (jsonOut) {
      fs.writeFileSync(jsonOut, `${JSON.stringify(result, null, 2)}\n`, 'utf-8');
    } else if (json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`\nProvisioned ${result.dataRoot}`);
      console.log(`  ${result.schema.collections} collections, ${result.schema.indexes} indexes`);
      console.log(`  ${result.runtime.reason}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // The installer reads this file to show the exact message, including the
    // free-space requirement, instead of a generic NSIS error dialog.
    if (messageFile) fs.writeFileSync(messageFile, message, 'utf-8');
    if (json) console.error(JSON.stringify({ ok: false, message }));
    else console.error(`\n${message}`);
    process.exitCode = (error as { code?: string }).code === 'PREFLIGHT_FAILED' ? 3 : 1;
  }
}

void main();
