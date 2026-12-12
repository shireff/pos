import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ComplianceEvidence, ComplianceRecorder } from '@packages/application-e-invoicing';

/**
 * Where the first real compliance call is kept.
 *
 * The point of recording the request and the response verbatim is that the first
 * call to ZATCA is evidence rather than a claim: whoever runs it can point at a
 * file with the exact bytes that went out and the exact body that came back,
 * including the error messages when it fails.
 *
 * The credentials are never written. The file records that the compliance
 * certificate was used and nothing about its value.
 */
export class FileComplianceRecorder implements ComplianceRecorder {
  public constructor(private readonly directory = process.env.ZATCA_EVIDENCE_DIR ?? '.zatca-evidence') {}

  public async record(evidence: ComplianceEvidence): Promise<string> {
    const target = path.resolve(this.directory);
    await mkdir(target, { recursive: true });
    const stamp = evidence.at.replace(/[:.]/g, '-');
    const file = path.join(target, `compliance-${evidence.branchId}-${stamp}.json`);
    await writeFile(file, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    return file;
  }
}
