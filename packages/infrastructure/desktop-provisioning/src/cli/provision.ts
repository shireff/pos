import { provisionLocalInstance } from '../provision';
import { resolveDataRoot } from '../paths';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const json = process.argv.includes('--json');
  const root = argument('root') ?? resolveDataRoot();
  try {
    const result = await provisionLocalInstance({
      root,
      mongodPath: argument('mongod'),
      port: argument('port') ? Number(argument('port')) : undefined,
      dbName: argument('db'),
      mode: process.argv.includes('--service') ? 'service' : 'process',
      dryRun: process.argv.includes('--dry-run'),
      log: json ? undefined : (line) => console.log(line),
    });
    if (json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`\nProvisioned ${result.dataRoot}`);
      console.log(`  ${result.schema.collections} collections, ${result.schema.indexes} indexes`);
      console.log(`  ${result.runtime.reason}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) console.error(JSON.stringify({ ok: false, message }));
    else console.error(`\n${message}`);
    process.exitCode = (error as { code?: string }).code === 'PREFLIGHT_FAILED' ? 3 : 1;
  }
}

void main();
