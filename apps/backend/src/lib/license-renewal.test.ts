import crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import {
  License,
  buildOfflineLicensePayload,
  canonicalLicensePayload,
  bytesToBase64,
  verifyOfflineLicense,
} from '@packages/domain-billing';

const KEY_ID = 'platform-license-key-1';
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const PUBLIC_KEY_B64 = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }))
  .subarray(-32)
  .toString('base64');
const PRIVATE_KEY_B64 = Buffer.from(privateKey.export({ format: 'der', type: 'pkcs8' })).toString('base64');

let root: string;
const original = {
  root: process.env.SMART_RETAIL_DATA_ROOT,
  key: process.env.LICENSE_PUBLIC_KEY,
  privateKey: process.env.LICENSE_SIGNING_PRIVATE_KEY,
};

function license(validTo: string, licenseName = 'Nady Market'): License {
  return License.issueActive({
    companyId: 'company-1',
    licenseName,
    issuedBy: 'admin-1',
    now: new Date('2026-12-01T00:00:00.000Z'),
    validFrom: new Date('2026-12-01T00:00:00.000Z'),
    validTo: new Date(validTo),
  });
}

function signed(fileLicense: License): string {
  const payload = buildOfflineLicensePayload(fileLicense, new Date('2026-12-01T00:00:00.000Z'));
  const signature = crypto.sign(null, Buffer.from(canonicalLicensePayload(payload)), privateKey);
  return JSON.stringify({
    algorithm: 'ed25519',
    keyId: KEY_ID,
    payload,
    signature: bytesToBase64(new Uint8Array(signature)),
  });
}

function installedPath(): string {
  return path.join(root, 'license.json');
}

const AS_OF = new Date('2026-12-12T00:00:00.000Z');

describe('renewing the license file without a human at the shop', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-renew-'));
    process.env.SMART_RETAIL_DATA_ROOT = root;
    process.env.LICENSE_PUBLIC_KEY = PUBLIC_KEY_B64;
    // The platform signs with this key, so what it writes verifies here.
    process.env.LICENSE_SIGNING_PRIVATE_KEY = PRIVATE_KEY_B64;
  });

  afterEach(() => {
    fs.chmodSync(root, 0o700);
    fs.rmSync(root, { recursive: true, force: true });
    process.env.SMART_RETAIL_DATA_ROOT = original.root;
    process.env.LICENSE_PUBLIC_KEY = original.key;
    process.env.LICENSE_SIGNING_PRIVATE_KEY = original.privateKey;
  });

  it('reuses an installed file that already matches the license', async () => {
    const current = license('2027-12-01T00:00:00.000Z');
    fs.writeFileSync(installedPath(), signed(current));
    const before = fs.readFileSync(installedPath(), 'utf-8');

    const { refreshInstalledLicense } = await import('./license-renewal');
    const result = await refreshInstalledLicense(current, AS_OF);

    expect(result).toMatchObject({ reinstalled: false, reason: 'installed-current' });
    expect(fs.readFileSync(installedPath(), 'utf-8')).toBe(before);
  });

  it('replaces the file when the license was renewed', async () => {
    const old = license('2027-01-01T00:00:00.000Z');
    fs.writeFileSync(installedPath(), signed(old));

    const renewed = license('2028-01-01T00:00:00.000Z');
    const { refreshInstalledLicense } = await import('./license-renewal');
    const result = await refreshInstalledLicense(renewed, AS_OF);

    expect(result).toMatchObject({ reinstalled: true, reason: 'renewed' });
    expect(result.file.payload.validTo).toBe('2028-01-01T00:00:00.000Z');

    // What landed on disk verifies, and carries the new validity.
    const onDisk = JSON.parse(fs.readFileSync(installedPath(), 'utf-8'));
    const check = await verifyOfflineLicense(onDisk, {
      verifier: { keyId: KEY_ID, verify: async (m, s) => crypto.verify(null, Buffer.from(m), publicKey, Buffer.from(s)) },
      companyId: 'company-1',
      asOf: AS_OF,
    });
    expect(check).toMatchObject({ valid: true, status: 'active' });
    expect(check.validTo).toBe('2028-01-01T00:00:00.000Z');
  });

  it('installs a file when the shop has none, and replaces a tampered one', async () => {
    const current = license('2027-12-01T00:00:00.000Z');
    const { refreshInstalledLicense } = await import('./license-renewal');

    const first = await refreshInstalledLicense(current, AS_OF);
    expect(first).toMatchObject({ reinstalled: true, reason: 'installed-missing' });

    const tampered = JSON.parse(fs.readFileSync(installedPath(), 'utf-8'));
    tampered.payload.validTo = '2099-01-01T00:00:00.000Z';
    fs.writeFileSync(installedPath(), JSON.stringify(tampered));

    const second = await refreshInstalledLicense(current, AS_OF);
    expect(second.reinstalled).toBe(true);
    expect(JSON.parse(fs.readFileSync(installedPath(), 'utf-8')).payload.validTo).toBe(
      '2027-12-01T00:00:00.000Z',
    );
  });

  it('still serves a verified file when the data folder cannot be written', async () => {
    fs.chmodSync(root, 0o500);
    const { refreshInstalledLicense } = await import('./license-renewal');

    const result = await refreshInstalledLicense(license('2027-12-01T00:00:00.000Z'), AS_OF);

    expect(result).toMatchObject({ reinstalled: false, reason: 'write-failed' });
    expect(result.file.payload.licenseName).toBe('Nady Market');
  });

  it('removes the installed file when the license stops permitting selling', async () => {
    fs.writeFileSync(installedPath(), signed(license('2027-12-01T00:00:00.000Z')));
    const { clearInstalledLicense } = await import('./license-renewal');

    expect(clearInstalledLicense()).toBe(true);
    expect(fs.existsSync(installedPath())).toBe(false);
    expect(clearInstalledLicense()).toBe(false);
  });
});
