import * as fs from 'fs';
import { formatDoctorReport, runDoctor } from '../doctor';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

/**
 * Installation check. Run by a tester on a real machine, with the network off:
 *
 *   node.exe doctor.cjs --root C:\SmartRetailOS --json-out C:\Temp\check.json
 *
 * Exit code 0 means PASS, 1 means FAIL. The last line of the output is the verdict.
 */
async function main(): Promise<void> {
  const jsonOut = argument('json-out');
  const report = await runDoctor({
    root: argument('root'),
    uri: argument('uri'),
    dbName: argument('db'),
  });
  if (jsonOut) fs.writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf-8');
  console.log(formatDoctorReport(report));
  process.exitCode = report.ok ? 0 : 1;
}

void main();
