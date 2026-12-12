import crypto from 'crypto';
import {
  base64ToBytes,
  buildOfflineLicensePayload,
  bytesToBase64,
  canonicalLicensePayload,
  type License,
  type LicenseSignatureVerifier,
  type OfflineLicenseFile,
} from '@packages/domain-billing';

/**
 * Signing and verification of the offline license file.
 *
 * A desktop install sells with no network, so the license it holds locally has to
 * be checkable on the device. The platform signs an Ed25519 snapshot at issue or
 * approval; the device keeps only the public key, so editing `validTo` in the
 * local file makes the signature fail instead of extending the license.
 *
 * Ed25519 in Node's built-in crypto: no paid KYC, no paid API, no per-call SDK.
 *
 * Configuration:
 *  - `LICENSE_SIGNING_PRIVATE_KEY` — base64 PKCS#8 DER of the platform key.
 *  - `LICENSE_PUBLIC_KEY`          — base64 raw (32-byte) Ed25519 public key.
 *  - `LICENSE_SIGNING_KEY_ID`      — optional key id echoed in each file.
 *
 * When neither is set the development key pair below is used, which is what makes
 * a local install work out of the box. It is a published key and proves nothing
 * about authorship; a production deployment must set both variables.
 */
const DEV_PRIVATE_KEY_PKCS8_B64 =
  'MC4CAQAwBQYDK2VwBCIEIHIlLJ38hccJngfXnrOU8TA+GDr2bJDoy4EpJperVXXV';
const DEV_PUBLIC_KEY_B64 = 'phOJ/podVaXdt7Jfz7IDyFUYgkThwwwlKzzLybJCPtQ=';

/** SPKI prefix that turns a raw 32-byte Ed25519 key into a DER public key. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export const LICENSE_SIGNING_KEY_ID = process.env.LICENSE_SIGNING_KEY_ID?.trim() || 'platform-license-key-1';

function privateKey(): crypto.KeyObject {
  const configured = process.env.LICENSE_SIGNING_PRIVATE_KEY?.trim();
  const der = Buffer.from(configured || DEV_PRIVATE_KEY_PKCS8_B64, 'base64');
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

export function licensePublicKeyBase64(): string {
  const configured = process.env.LICENSE_PUBLIC_KEY?.trim();
  if (configured) return configured;
  const der = crypto.createPublicKey(privateKey()).export({ format: 'der', type: 'spki' });
  return Buffer.from(der).subarray(-32).toString('base64');
}

/** True when the platform is signing with its own key rather than the dev one. */
export function isLicenseSigningConfigured(): boolean {
  return Boolean(process.env.LICENSE_SIGNING_PRIVATE_KEY?.trim());
}

/**
 * Produces the signed file a device stores for offline use.
 *
 * `tenantSlug` is the client's link label. A desktop or offline install names its
 * tenant with it on every request, exactly as the browser names it in its
 * subdomain, so the licence is where the install learns it.
 */
export function signOfflineLicense(
  license: License,
  signedAt: Date,
  tenantSlug?: string,
): OfflineLicenseFile {
  const payload = buildOfflineLicensePayload(license, signedAt, tenantSlug);
  const message = Buffer.from(canonicalLicensePayload(payload), 'utf8');
  const signature = crypto.sign(null, message, privateKey());
  return {
    algorithm: 'ed25519',
    keyId: LICENSE_SIGNING_KEY_ID,
    payload,
    signature: bytesToBase64(new Uint8Array(signature)),
  };
}

/** Verifies an offline license file against the platform's public key. */
export class NodeLicenseSignatureVerifier implements LicenseSignatureVerifier {
  public readonly keyId = LICENSE_SIGNING_KEY_ID;

  private readonly publicKey: crypto.KeyObject;

  public constructor(publicKeyB64: string = licensePublicKeyBase64()) {
    const raw = Buffer.from(publicKeyB64, 'base64');
    if (raw.length !== 32) {
      throw new Error('LICENSE_PUBLIC_KEY must be a base64 raw Ed25519 public key (32 bytes).');
    }
    this.publicKey = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: 'der',
      type: 'spki',
    });
  }

  public async verify(message: Uint8Array, signature: Uint8Array): Promise<boolean> {
    try {
      return crypto.verify(
        null,
        Buffer.from(message),
        this.publicKey,
        Buffer.from(signature),
      );
    } catch {
      return false;
    }
  }
}

export { base64ToBytes };
