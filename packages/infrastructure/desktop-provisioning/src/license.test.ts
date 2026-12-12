import { describe, it, expect, beforeEach } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildOfflineLicensePayload,
  bytesToBase64,
  canonicalLicensePayload,
  type License,
  type OfflineLicenseFile,
} from '@packages/domain-billing';
import { LICENSE_KEY_ID_ENV, LICENSE_PUBLIC_KEY_ENV, installOfflineLicense, inspectInstalledLicense } from './license';
import { layoutFor } from './paths';

// A throwaway Ed25519 pair for the test: the device only ever holds the public key.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const publicKeyB64 = bytesToBase64(new Uint8Array(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)));

const env = {
  [LICENSE_PUBLIC_KEY_ENV]: publicKeyB64,
  [LICENSE_KEY_ID_ENV]: 'test-key-1',
};

function license(overrides: Partial<License> = {}): License {
  return {
    id: 'lic-1',
    companyId: 'company-1',
    licenseNumber: 'SROS-0001',
    licenseName: 'Cairo shop',
    issuedBy: 'platform-admin',
    issuedAt: '2026-01-01T00:00:00.000Z',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2099-01-01T00:00:00.000Z',
    storedStatus: 'active',
    pointsOfSaleLimit: 3,
    allowMultiplePos: true,
    approvedAt: '2026-01-01T00:00:00.000Z',
    approvedBy: 'platform-admin',
    ...overrides,
  } as License;
}

function signedFile(payloadLicense: License = license()): OfflineLicenseFile {
  const payload = buildOfflineLicensePayload(payloadLicense, new Date('2026-01-01T00:00:00.000Z'));
  const signature = crypto.sign(null, Buffer.from(canonicalLicensePayload(payload), 'utf8'), privateKey);
  return { algorithm: 'ed25519', keyId: 'test-key-1', payload, signature: bytesToBase64(new Uint8Array(signature)) };
}

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-license-'));
});

function writeLicense(file: unknown): string {
  const target = path.join(root, 'supplied-license.json');
  fs.writeFileSync(target, JSON.stringify(file, null, 2));
  return target;
}

describe('offline licence at install time', () => {
  it('installs a signed licence and verifies it from the file afterwards', async () => {
    const layout = layoutFor(root);
    const result = await installOfflineLicense({
      layout,
      licensePath: writeLicense(signedFile()),
      env,
      asOf: new Date('2026-06-01T00:00:00.000Z'),
    });

    expect(result.installed).toBe(true);
    expect(result.check.canSell).toBe(true);
    expect(fs.existsSync(result.path)).toBe(true);

    const inspected = await inspectInstalledLicense(layout, env);
    expect(inspected?.licenseNumber).toBe('SROS-0001');
    expect(inspected?.canSell).toBe(true);
  });

  it('refuses a file whose payload was edited to extend the expiry', async () => {
    const file = signedFile();
    const tampered = { ...file, payload: { ...file.payload, validTo: '2199-01-01T00:00:00.000Z' } };
    const layout = layoutFor(root);

    await expect(
      installOfflineLicense({ layout, licensePath: writeLicense(tampered), env }),
    ).rejects.toThrow(/not signed by the platform key/i);
    expect(fs.existsSync(path.join(layout.configDir, 'license.json'))).toBe(false);
  });

  it('refuses a file signed with another key', async () => {
    const other = crypto.generateKeyPairSync('ed25519');
    const payload = buildOfflineLicensePayload(license(), new Date('2026-01-01T00:00:00.000Z'));
    const signature = crypto.sign(null, Buffer.from(canonicalLicensePayload(payload), 'utf8'), other.privateKey);
    const file = { algorithm: 'ed25519', keyId: 'test-key-1', payload, signature: bytesToBase64(new Uint8Array(signature)) };

    await expect(
      installOfflineLicense({ layout: layoutFor(root), licensePath: writeLicense(file), env }),
    ).rejects.toThrow(/not signed by the platform key/i);
  });

  it('keeps a valid licence on upgrade instead of replacing it', async () => {
    const layout = layoutFor(root);
    await installOfflineLicense({ layout, licensePath: writeLicense(signedFile()), env });

    const renewal = signedFile(license({ licenseName: 'Renewed' }));
    const result = await installOfflineLicense({ layout, licensePath: writeLicense(renewal), env });

    expect(result.keptExisting).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(layout.configDir, 'license.json'), 'utf-8')).payload.licenseName).toBe(
      'Cairo shop',
    );
  });

  it('replaces only when asked', async () => {
    const layout = layoutFor(root);
    await installOfflineLicense({ layout, licensePath: writeLicense(signedFile()), env });
    const renewal = signedFile(license({ licenseName: 'Renewed' }));
    const result = await installOfflineLicense({
      layout,
      licensePath: writeLicense(renewal),
      env,
      replace: true,
    });

    expect(result.installed).toBe(true);
    expect(result.check.licenseName).toBe('Renewed');
  });

  it('refuses a licence file when the installer carries no public key', async () => {
    await expect(
      installOfflineLicense({ layout: layoutFor(root), licensePath: writeLicense(signedFile()), env: {} }),
    ).rejects.toThrow(/no platform public key/i);
  });
});
