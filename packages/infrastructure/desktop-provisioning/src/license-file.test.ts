import crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, it, expect } from 'vitest';
import { License, buildOfflineLicensePayload, canonicalLicensePayload, bytesToBase64 } from '@packages/domain-billing';
import {
  installLicenseFile,
  LicenseFileError,
  hasInstalledLicense,
  readInstalledLicense,
  verifyLicenseFile,
} from './license-file';
import { layoutFor } from './paths';

const KEY_ID = 'test-key';
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const PUBLIC_KEY_B64 = Buffer.from(
  publicKey.export({ format: 'der', type: 'spki' }),
).subarray(-32).toString('base64');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-license-'));
  dirs.push(dir);
  return dir;
}

/** A signed file, exactly as the platform would hand it over. */
function signedLicenseFile(validTo: string, companyId = 'company-1'): string {
  const license = License.issueActive({
    companyId,
    licenseName: 'Nady Market',
    issuedBy: 'admin-1',
    now: new Date('2026-12-01T00:00:00.000Z'),
    validFrom: new Date('2026-12-01T00:00:00.000Z'),
    validTo: new Date(validTo),
  });
  const payload = buildOfflineLicensePayload(license, new Date('2026-12-01T00:00:00.000Z'));
  const signature = crypto.sign(null, Buffer.from(canonicalLicensePayload(payload)), privateKey);
  const file = {
    algorithm: 'ed25519' as const,
    keyId: KEY_ID,
    payload,
    signature: bytesToBase64(new Uint8Array(signature)),
  };

  const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-src-')), 'license.json');
  fs.writeFileSync(filePath, JSON.stringify(file, null, 2));
  return filePath;
}

describe('installing a license file at provisioning time', () => {
  it('verifies with the public key alone and places the file in the data folder', async () => {
    const root = tempRoot();
    const source = signedLicenseFile('2027-12-01T00:00:00.000Z');

    const result = await installLicenseFile(source, {
      root,
      publicKey: PUBLIC_KEY_B64,
      keyId: KEY_ID,
      companyId: 'company-1',
      asOf: new Date('2026-12-12T00:00:00.000Z'),
    });

    expect(result.check).toMatchObject({ valid: true, licenseName: 'Nady Market' });
    expect(result.licenseFile).toBe(layoutFor(root).licenseFile);
    expect(fs.existsSync(result.licenseFile)).toBe(true);
    expect(hasInstalledLicense({ root })).toBe(true);

    // The shop reads it back through the same check the app runs later.
    const read = await readInstalledLicense({
      root,
      publicKey: PUBLIC_KEY_B64,
      keyId: KEY_ID,
      asOf: new Date('2026-12-12T00:00:00.000Z'),
    });
    expect(read).toMatchObject({ valid: true, canSell: true });
  });

  it('refuses a file that was edited after signing, and writes nothing', async () => {
    const root = tempRoot();
    const source = signedLicenseFile('2027-12-01T00:00:00.000Z');
    const edited = JSON.parse(fs.readFileSync(source, 'utf-8')) as { payload: { validTo: string } };
    edited.payload.validTo = '2099-01-01T00:00:00.000Z';
    fs.writeFileSync(source, JSON.stringify(edited));

    await expect(
      installLicenseFile(source, {
        root,
        publicKey: PUBLIC_KEY_B64,
        keyId: KEY_ID,
        asOf: new Date('2026-12-12T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'LICENSE_FILE_INVALID' });

    expect(hasInstalledLicense({ root })).toBe(false);
  });

  it('refuses a file signed for another company', async () => {
    const source = signedLicenseFile('2027-12-01T00:00:00.000Z', 'company-2');

    await expect(
      installLicenseFile(source, {
        root: tempRoot(),
        publicKey: PUBLIC_KEY_B64,
        keyId: KEY_ID,
        companyId: 'company-1',
      }),
    ).rejects.toBeInstanceOf(LicenseFileError);
  });

  it('refuses an expired license rather than installing something that cannot sell', async () => {
    const source = signedLicenseFile('2026-12-05T00:00:00.000Z');

    await expect(
      installLicenseFile(source, {
        root: tempRoot(),
        publicKey: PUBLIC_KEY_B64,
        keyId: KEY_ID,
        asOf: new Date('2026-12-12T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'LICENSE_FILE_EXPIRED' });
  });

  it('says plainly when no license is installed', async () => {
    await expect(
      readInstalledLicense({ root: tempRoot(), publicKey: PUBLIC_KEY_B64, keyId: KEY_ID }),
    ).rejects.toMatchObject({ code: 'LICENSE_FILE_MISSING' });
  });

  it('reports a file it cannot parse instead of crashing', async () => {
    const source = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-bad-')), 'license.json');
    fs.writeFileSync(source, 'not json');

    await expect(
      verifyLicenseFile(source, { publicKey: PUBLIC_KEY_B64, keyId: KEY_ID }),
    ).rejects.toMatchObject({ code: 'LICENSE_FILE_INVALID' });
  });
});
