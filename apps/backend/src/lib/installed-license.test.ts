import crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { License, buildOfflineLicensePayload, canonicalLicensePayload, bytesToBase64 } from '@packages/domain-billing';

const KEY_ID = 'platform-license-key-1';
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const PUBLIC_KEY_B64 = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }))
  .subarray(-32)
  .toString('base64');

let root: string;
const original = { root: process.env.SMART_RETAIL_DATA_ROOT, key: process.env.LICENSE_PUBLIC_KEY };

function writeLicense(validTo: string, companyId = 'company-1'): void {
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
  fs.writeFileSync(
    path.join(root, 'license.json'),
    JSON.stringify({ algorithm: 'ed25519', keyId: KEY_ID, payload, signature: bytesToBase64(new Uint8Array(signature)) }),
  );
}

describe('the license file the installer placed in the data folder', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-installed-'));
    process.env.SMART_RETAIL_DATA_ROOT = root;
    process.env.LICENSE_PUBLIC_KEY = PUBLIC_KEY_B64;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    process.env.SMART_RETAIL_DATA_ROOT = original.root;
    process.env.LICENSE_PUBLIC_KEY = original.key;
  });

  it('serves it as the license when the database has none', async () => {
    writeLicense('2027-12-01T00:00:00.000Z');
    const { loadInstalledLicense } = await import('./installed-license');

    const installed = await loadInstalledLicense('company-1', new Date('2026-12-12T00:00:00.000Z'));

    expect(installed?.license.licenseName).toBe('Nady Market');
    expect(installed?.license.statusAt(new Date('2026-12-12T00:00:00.000Z'))).toBe('active');
    expect(installed?.file.signature).toBeTruthy();
  });

  it('ignores an expired file rather than selling on it', async () => {
    writeLicense('2026-12-05T00:00:00.000Z');
    const { loadInstalledLicense } = await import('./installed-license');

    expect(await loadInstalledLicense('company-1', new Date('2026-12-12T00:00:00.000Z'))).toBeNull();
  });

  it('ignores a file that was edited, and one issued for another company', async () => {
    writeLicense('2027-12-01T00:00:00.000Z');
    const file = JSON.parse(fs.readFileSync(path.join(root, 'license.json'), 'utf-8')) as {
      payload: { validTo: string };
    };
    file.payload.validTo = '2099-01-01T00:00:00.000Z';
    fs.writeFileSync(path.join(root, 'license.json'), JSON.stringify(file));

    const { loadInstalledLicense } = await import('./installed-license');
    expect(await loadInstalledLicense('company-1', new Date('2026-12-12T00:00:00.000Z'))).toBeNull();

    writeLicense('2027-12-01T00:00:00.000Z', 'company-2');
    expect(await loadInstalledLicense('company-1', new Date('2026-12-12T00:00:00.000Z'))).toBeNull();
  });

  it('returns nothing when no file was installed', async () => {
    const { loadInstalledLicense } = await import('./installed-license');
    expect(await loadInstalledLicense('company-1')).toBeNull();
  });
});
