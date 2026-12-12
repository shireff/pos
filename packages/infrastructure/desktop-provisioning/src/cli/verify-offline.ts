import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runOfflineProof } from '../offline-proof';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const json = process.argv.includes('--json');
  const keep = process.argv.includes('--keep');
  const root = argument('root') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-proof-'));
  const log = json ? undefined : (line: string) => console.log(line);

  try {
    const report = await runOfflineProof({
      root,
      mongodPath: argument('mongod'),
      port: argument('port') ? Number(argument('port')) : undefined,
      log,
    });
    if (json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`\nOffline proof ${report.ok ? 'PASSED' : 'FAILED'} in ${root}`);
      if (report.sale) {
        console.log(
          `  sale ${report.sale.orderId}: ${report.sale.status}, ${report.sale.grandTotalPiasters} piasters, ` +
            `${report.sale.receiptBytes} receipt bytes, outbox ${report.sale.outboxPendingBefore} -> ${report.sale.outboxPendingAfterAck}`,
        );
      }
    }
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    console.error(`\nOffline proof FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    if (!keep && !argument('root')) fs.rmSync(root, { recursive: true, force: true });
  }
}

void main();
