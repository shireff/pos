import * as fs from 'fs';
import * as path from 'path';
import { installLicenseFile, LicenseFileError, readInstalledLicense } from '../license-file';
import { layoutFor, resolveDataRoot } from '../paths';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

/**
 * Installs the signed license file on an existing installation, or replaces it.
 *
 * The installer runs this as part of provisioning; it is separate so a license
 * that arrives later, or a renewal, can be installed without re-running the whole
 * install. The file is verified with the public key before it is written.
 */
async function main(): Promise<void> {
  const json = process.argv.includes('--json');
  const source = argument('license');
  const publicKey = argument('license-public-key');
  const keyId = argument('license-key-id') ?? 'platform-license-key-1';
  const root = argument('root') ?? resolveDataRoot();

  if (!source || !publicKey) {
    console.error(
      'Usage: install-license --license <file> --license-public-key <base64> [--license-key-id <id>] [--company <companyId>] [--root <dataRoot>] [--json]',
    );
    process.exitCode = 2;
    return;
  }

  try {
    const result = await installLicenseFile(source, {
      root,
      publicKey,
      keyId,
      companyId: argument('company'),
    });

    // Read it back through the same check the app uses, so the installer reports
    // what the shop will actually see on its first start.
    const check = await readInstalledLicense({ root, publicKey, keyId, companyId: argument('company') });

    if (json) {
      console.log(
        JSON.stringify(
          { ok: true, licenseFile: result.licenseFile, check },
          null,
          2,
        ),
      );
    } else {
      console.log(`Installed ${result.licenseFile}`);
      console.log(`  ${check.licenseNumber ?? ''} — ${check.licenseName ?? ''}`);
      console.log(`  valid ${check.validFrom ?? '?'} to ${check.validTo ?? '?'}`);
      console.log(`  ${check.pointsOfSaleLimit ?? '?'} point(s) of sale, multiple POS ${check.allowMultiplePos ? 'allowed' : 'not allowed'}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) console.error(JSON.stringify({ ok: false, code: (error as LicenseFileError).code, message }));
    else console.error(`\n${message}`);
    process.exitCode = 3;
  }
}

void main();
