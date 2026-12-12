import crypto from 'crypto';
import { describe, it, expect } from 'vitest';
import { License } from './license.entity';
import {
  buildOfflineLicensePayload,
  canonicalLicensePayload,
  verifyOfflineLicense,
  bytesToBase64,
  type LicenseSignatureVerifier,
  type OfflineLicenseFile,
} from './offline-license';

const NOW = new Date('2026-12-12T09:00:00.000Z');
const KEY_ID = 'test-key';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const rawPublic = Buffer.from(publicKey.export({ format: 'der', type: 'spki' })).subarray(-32);

/** The Node adapter the backend uses, inline so the domain test needs no app code. */
const verifier: LicenseSignatureVerifier = {
  keyId: KEY_ID,
  verify: async (message, signature) => crypto.verify(null, Buffer.from(message), publicKey, Buffer.from(signature)),
};

function license(validTo: string): License {
  return License.issueActive({
    companyId: 'company-1',
    licenseName: 'Nady Market',
    issuedBy: 'admin-1',
    now: NOW,
    validTo: new Date(validTo),
  });
}

function signedFile(validTo: string): OfflineLicenseFile {
  const payload = buildOfflineLicensePayload(license(validTo), NOW);
  const signature = crypto.sign(null, Buffer.from(canonicalLicensePayload(payload)), privateKey);
  return { algorithm: 'ed25519', keyId: KEY_ID, payload, signature: bytesToBase64(new Uint8Array(signature)) };
}

describe('offline license', () => {
  it('verifies a signed snapshot and derives its status with no server', async () => {
    const check = await verifyOfflineLicense(signedFile('2027-12-12T09:00:00.000Z'), {
      verifier,
      companyId: 'company-1',
      asOf: NOW,
    });

    expect(check).toMatchObject({ valid: true, status: 'active', canSell: true, failure: null });
    expect(check.licenseName).toBe('Nady Market');
  });

  it('reports expired from validTo alone, offline, once the date passes', async () => {
    const check = await verifyOfflineLicense(signedFile('2027-01-01T00:00:00.000Z'), {
      verifier,
      asOf: new Date('2027-01-02T00:00:00.000Z'),
    });

    expect(check).toMatchObject({ valid: false, status: 'expired', canSell: false, failure: 'not_active' });
  });

  it('rejects a file whose validTo was edited by hand', async () => {
    const file = signedFile('2027-01-01T00:00:00.000Z');
    const tampered: OfflineLicenseFile = {
      ...file,
      payload: { ...file.payload, validTo: '2099-01-01T00:00:00.000Z' },
    };

    const check = await verifyOfflineLicense(tampered, { verifier, asOf: NOW });
    expect(check).toMatchObject({ valid: false, failure: 'signature_invalid' });
  });

  it('rejects a file signed for another company', async () => {
    const check = await verifyOfflineLicense(signedFile('2027-12-12T09:00:00.000Z'), {
      verifier,
      companyId: 'company-2',
      asOf: NOW,
    });

    expect(check).toMatchObject({ valid: false, failure: 'company_mismatch' });
  });

  it('rejects a file from a key it does not hold, and fails closed with no file', async () => {
    const file = signedFile('2027-12-12T09:00:00.000Z');
    expect(await verifyOfflineLicense({ ...file, keyId: 'other-key' }, { verifier })).toMatchObject({
      valid: false,
      failure: 'signature_invalid',
    });
    expect(await verifyOfflineLicense(null, { verifier })).toMatchObject({
      valid: false,
      failure: 'malformed',
    });
  });

  it('carries the fields a device needs to enforce its own limits', async () => {
    const check = await verifyOfflineLicense(signedFile('2027-12-12T09:00:00.000Z'), {
      verifier,
      asOf: NOW,
    });

    expect(check.pointsOfSaleLimit).toBe(1);
    expect(check.allowMultiplePos).toBe(false);
    expect(check.licenseNumber).toMatch(/^LIC-2026-/);
    expect(rawPublic.length).toBe(32);
  });
});

/**
 * The licence carries the tenant the install belongs to.
 *
 * A desktop install names its tenant on every request, and the licence is where it
 * learns which one it is. Adding the field must not break a file that was signed
 * before it existed, so its absence has to leave the canonical bytes untouched.
 */
describe('offline licence tenant slug', () => {
  const licence = {
    id: 'lic-1',
    companyId: 'company-1',
    licenseNumber: 'L-1',
    licenseName: 'Main',
    issuedBy: 'platform',
    issuedAt: '2026-01-01T00:00:00.000Z',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2027-01-01T00:00:00.000Z',
    storedStatus: 'active',
    pointsOfSaleLimit: 2,
    allowMultiplePos: true,
    approvedAt: null,
    approvedBy: null,
  } as unknown as Parameters<typeof buildOfflineLicensePayload>[0];

  const signedAt = new Date('2026-01-02T00:00:00.000Z');

  it('includes the slug it was issued for', () => {
    const payload = buildOfflineLicensePayload(licence, signedAt, 'abu-tarek');
    expect(payload.tenantSlug).toBe('abu-tarek');
    expect(canonicalLicensePayload(payload)).toContain('abu-tarek');
  });

  it('leaves a licence signed without a slug byte-identical', () => {
    const before = buildOfflineLicensePayload(licence, signedAt);
    expect(before.tenantSlug).toBeUndefined();
    expect(canonicalLicensePayload(before)).not.toContain('tenantSlug');
  });
});
